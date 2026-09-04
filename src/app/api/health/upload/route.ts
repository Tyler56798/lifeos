import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { getHealthActorReal } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 120;

const MODEL = process.env.CLAUDE_MODEL ?? "claude-sonnet-5";

const BLOOD_PROMPT = `Extract every lab marker from this blood panel PDF (Quest/Labcorp style). Return ONLY compact JSON, no prose, no markdown fences, no spaces after separators:
{"date":"YYYY-MM-DD or null","markers":[{"name":"...","value":number,"unit":"...","ref_range":"... or null","flag":"high|low|null"}]}
Rules: date = collection date if shown. Include ALL result rows across every page and panel section. Skip narrative comments. If a value is "<X" or ">X" use X as the number.`;

const DEXA_PROMPT = `Extract the body composition results from this DEXA scan PDF. Return ONLY JSON (no prose, no markdown fences):
{"date": "YYYY-MM-DD or null", "body_fat_pct": number, "lean_mass_lb": number, "fat_mass_lb": number}
Convert kg to lb (×2.20462) if needed.`;

function parseJson(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/^```(json)?/m, "").replace(/```\s*$/m, "").trim();
  const start = cleaned.indexOf("{");
  if (start === -1) return null;
  const body = cleaned.slice(start);
  const end = body.lastIndexOf("}");
  if (end !== -1) {
    try {
      return JSON.parse(body.slice(0, end + 1));
    } catch {
      /* fall through to salvage */
    }
  }
  // Salvage a truncated markers array: cut at the last complete object
  const lastComplete = body.lastIndexOf("},");
  if (lastComplete !== -1) {
    try {
      return JSON.parse(body.slice(0, lastComplete + 1) + "]}");
    } catch {
      return null;
    }
  }
  return null;
}

// Upload a blood-panel or DEXA PDF → private bucket → Claude extracts values.
export async function POST(request: Request) {
  const user = await getHealthActorReal();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const kind = form?.get("kind");
  if (!(file instanceof File) || (kind !== "blood" && kind !== "dexa")) {
    return NextResponse.json({ error: "file (PDF) and kind (blood|dexa) required" }, { status: 400 });
  }
  if (file.size > 25 * 1024 * 1024) {
    return NextResponse.json({ error: "PDF too large (25MB max)" }, { status: 400 });
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const admin = createAdminClient();
  const path = `${user.id}/${kind}/${Date.now()}-${file.name.replace(/[^\w.-]/g, "_")}`;

  const { error: upErr } = await admin.storage
    .from("health-docs")
    .upload(path, bytes, { contentType: "application/pdf" });
  if (upErr) return NextResponse.json({ error: `Upload failed: ${upErr.message}` }, { status: 500 });

  // Extract with Claude vision. Streaming + a large token budget: full Quest
  // panels carry dozens of markers and were previously truncating mid-JSON.
  let extracted: Record<string, unknown> | null = null;
  let failReason: string | null = null;
  try {
    const anthropic = new Anthropic();
    const stream = anthropic.messages.stream({
      model: MODEL,
      max_tokens: 16000,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "document",
              source: {
                type: "base64",
                media_type: "application/pdf",
                data: bytes.toString("base64"),
              },
            },
            { type: "text", text: kind === "blood" ? BLOOD_PROMPT : DEXA_PROMPT },
          ],
        },
      ],
    });
    const response = await stream.finalMessage();
    if (response.stop_reason === "refusal") {
      failReason = "model declined the document";
    } else {
      const text = response.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");
      extracted = parseJson(text);
      if (!extracted) {
        failReason = `could not parse extraction output (stop: ${response.stop_reason}, ${text.length} chars)`;
        console.error("Unparseable extraction output:", text.slice(0, 500));
      }
    }
  } catch (e) {
    failReason = e instanceof Error ? e.message : "extraction request failed";
    console.error("Extraction failed:", e);
  }

  // No junk rows: if extraction failed, remove the upload and report why.
  if (!extracted) {
    await admin.storage.from("health-docs").remove([path]);
    return NextResponse.json(
      { error: `Extraction failed — ${failReason ?? "unknown"}. Nothing was saved; try again.` },
      { status: 422 }
    );
  }

  const docDate =
    typeof extracted?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(extracted.date)
      ? extracted.date
      : null;

  if (kind === "blood") {
    const markerCount = Array.isArray(extracted.markers) ? extracted.markers.length : 0;
    if (markerCount === 0) {
      await admin.storage.from("health-docs").remove([path]);
      return NextResponse.json(
        { error: "Extraction returned zero markers — nothing saved. Is this the full results PDF?" },
        { status: 422 }
      );
    }
    const { data, error } = await admin
      .from("blood_panels")
      .insert({
        user_id: user.id,
        date: docDate,
        file_ref: path,
        extracted_json: extracted,
      })
      .select("id")
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, id: data.id, kind, markers: markerCount, extracted: true });
  }

  if (typeof extracted.body_fat_pct !== "number") {
    await admin.storage.from("health-docs").remove([path]);
    return NextResponse.json(
      { error: "Extraction found no body-fat % — nothing saved. Is this the DEXA results PDF?" },
      { status: 422 }
    );
  }
  const { data, error } = await admin
    .from("dexa_scans")
    .insert({
      user_id: user.id,
      date: docDate,
      body_fat_pct: typeof extracted?.body_fat_pct === "number" ? extracted.body_fat_pct : null,
      lean_mass_lb: typeof extracted?.lean_mass_lb === "number" ? extracted.lean_mass_lb : null,
      fat_mass_lb: typeof extracted?.fat_mass_lb === "number" ? extracted.fat_mass_lb : null,
      file_ref: path,
    })
    .select("id, body_fat_pct")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({
    ok: true,
    id: data.id,
    kind,
    body_fat_pct: data.body_fat_pct,
    extracted: !!extracted,
  });
}
