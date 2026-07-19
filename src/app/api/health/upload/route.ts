import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { getOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 120;

const MODEL = process.env.CLAUDE_MODEL ?? "claude-sonnet-5";

const BLOOD_PROMPT = `Extract every lab marker from this blood panel PDF. Return ONLY JSON (no prose, no markdown fences):
{"date": "YYYY-MM-DD or null", "markers": [{"name": "...", "value": number, "unit": "...", "ref_range": "... or null", "flag": "high|low|null"}]}`;

const DEXA_PROMPT = `Extract the body composition results from this DEXA scan PDF. Return ONLY JSON (no prose, no markdown fences):
{"date": "YYYY-MM-DD or null", "body_fat_pct": number, "lean_mass_lb": number, "fat_mass_lb": number}
Convert kg to lb (×2.20462) if needed.`;

function parseJson(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/^```(json)?/m, "").replace(/```\s*$/m, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

// Upload a blood-panel or DEXA PDF → private bucket → Claude extracts values.
export async function POST(request: Request) {
  const user = await getOwner();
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

  // Extract with Claude vision
  let extracted: Record<string, unknown> | null = null;
  try {
    const anthropic = new Anthropic();
    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 4000,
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
    if (response.stop_reason !== "refusal") {
      const text = response.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");
      extracted = parseJson(text);
    }
  } catch (e) {
    console.error("Extraction failed:", e);
  }

  const docDate =
    typeof extracted?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(extracted.date)
      ? extracted.date
      : null;

  if (kind === "blood") {
    const { data, error } = await admin
      .from("blood_panels")
      .insert({
        user_id: user.id,
        date: docDate,
        file_ref: path,
        extracted_json: extracted ?? {},
      })
      .select("id")
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const markers = Array.isArray(extracted?.markers) ? extracted.markers.length : 0;
    return NextResponse.json({ ok: true, id: data.id, kind, markers, extracted: !!extracted });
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
