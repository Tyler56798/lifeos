import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { getRealOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

const MODEL = process.env.CLAUDE_MODEL ?? "claude-fable-5";

const saveRoutineTool: Anthropic.Tool = {
  name: "save_routine",
  description: "Save the parsed workout split.",
  input_schema: {
    type: "object",
    properties: {
      days: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "Day name, e.g. 'Chest' or 'Back & Biceps'" },
            weekday: {
              type: "string",
              enum: ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"],
              description: "Default weekday if the notes assign one; omit otherwise",
            },
            exercises: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  muscle_group: { type: "string", description: "chest, triceps, biceps, shoulders, abs, back, legs, ..." },
                  sets: { type: "number", description: "Target working sets (default 3)" },
                  rep_low: { type: "number" },
                  rep_high: { type: "number" },
                  equipment: {
                    type: "string",
                    enum: ["barbell", "dumbbell", "cable", "machine", "smith", "bodyweight", "other"],
                    description: "Infer from the exercise name (DB/dumbbell → dumbbell, cable/pulldown/pushdown → cable, bench/squat/deadlift/row with no qualifier → barbell)",
                  },
                  weight: { type: "number", description: "Current working weight in lb if the notes state one" },
                  notes: { type: "string", description: "Cues, machine settings, tempo — anything else from the notes" },
                },
                required: ["name"],
              },
            },
          },
          required: ["name", "exercises"],
        },
      },
    },
    required: ["days"],
  },
};

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

// Owner's progression steps: dumbbells jump 5 lb, cable stacks 0.5 lb,
// barbell bench 2.5 lb (micro plates), everything else 5.
function incrementFor(equipment: string | null | undefined, name: string): number {
  const eq = (equipment ?? "").toLowerCase();
  if (eq === "cable") return 0.5;
  if (eq === "barbell" && /bench/i.test(name)) return 2.5;
  return 5;
}

// Paste raw workout notes → Claude structures them into split days + exercises.
export async function POST(request: Request) {
  const user = await getRealOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: "ANTHROPIC_API_KEY is not set" }, { status: 500 });
  }

  const body = await request.json().catch(() => null);
  const notes = typeof body?.notes === "string" ? body.notes.trim() : "";
  if (!notes || notes.length > 20000) {
    return NextResponse.json({ error: "notes required (max 20k chars)" }, { status: 400 });
  }

  const anthropic = new Anthropic();
  const response = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 4000,
    tools: [saveRoutineTool],
    tool_choice: { type: "tool", name: "save_routine" },
    messages: [
      {
        role: "user",
        content:
          "Parse these personal workout notes into a structured split. Keep exercise names as " +
          "written (cleaned up), preserve set/rep schemes when stated, and put anything else " +
          "(cues, machine settings, seat positions, tempo) in notes. If the notes describe " +
          "muscle groups without day assignments, group them into sensible days. Do not invent " +
          "exercises that are not in the notes.\n\n" +
          notes,
      },
    ],
  });

  const toolUse = response.content.find((b) => b.type === "tool_use");
  const parsed = toolUse?.type === "tool_use" ? (toolUse.input as {
    days?: {
      name?: string;
      weekday?: string;
      exercises?: {
        name?: string;
        muscle_group?: string;
        sets?: number;
        rep_low?: number;
        rep_high?: number;
        equipment?: string;
        weight?: number;
        notes?: string;
      }[];
    }[];
  }) : null;
  if (!parsed?.days?.length) {
    return NextResponse.json({ error: "Could not parse a routine out of those notes" }, { status: 422 });
  }

  const admin = createAdminClient();
  // Replace: retire the current split but keep its history (sets reference old rows).
  await admin.from("gym_days").update({ active: false }).eq("user_id", user.id).eq("active", true);
  await admin.from("gym_exercises").update({ active: false }).eq("user_id", user.id).eq("active", true);

  let dayCount = 0;
  let exerciseCount = 0;
  for (const [di, day] of parsed.days.entries()) {
    if (!day.name) continue;
    const weekday = day.weekday ? WEEKDAYS.indexOf(day.weekday.toLowerCase()) : -1;
    const { data: dayRow, error: dayErr } = await admin
      .from("gym_days")
      .upsert(
        {
          user_id: user.id,
          name: day.name,
          default_weekday: weekday >= 0 ? weekday : null,
          position: di,
          active: true,
        },
        { onConflict: "user_id,name" }
      )
      .select("id")
      .single();
    if (dayErr || !dayRow) continue;
    dayCount++;
    for (const [ei, ex] of (day.exercises ?? []).entries()) {
      if (!ex.name) continue;
      const { error: exErr } = await admin.from("gym_exercises").upsert(
        {
          user_id: user.id,
          day_id: dayRow.id,
          name: ex.name,
          muscle_group: ex.muscle_group ?? null,
          target_sets: Number.isInteger(ex.sets) && ex.sets! > 0 ? ex.sets : 3,
          rep_low: Number.isInteger(ex.rep_low) ? ex.rep_low : null,
          rep_high: Number.isInteger(ex.rep_high) ? ex.rep_high : null,
          equipment: ex.equipment ?? null,
          increment_lb: incrementFor(ex.equipment, ex.name),
          current_weight: Number.isFinite(Number(ex.weight)) && Number(ex.weight) > 0 ? Number(ex.weight) : null,
          notes: ex.notes ?? null,
          position: ei,
          active: true,
        },
        { onConflict: "user_id,day_id,name" }
      );
      if (!exErr) exerciseCount++;
    }
  }

  return NextResponse.json({ ok: true, days: dayCount, exercises: exerciseCount });
}
