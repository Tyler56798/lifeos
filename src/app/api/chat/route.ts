import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { netWorthTotals } from "@/lib/finance";
import { dueOn, todayET as suppToday, type Compound } from "@/lib/supplements";
import { getWaterState } from "@/lib/water";
import { getViewer } from "@/lib/auth";

export const maxDuration = 60;

// Tools the coach may use — health only. Everything money/task related stays
// owner-only, as does registering the coach.
const COACH_TOOLS = new Set([
  "delete_log",
  "log_health_metric",
  "log_food",
  "log_macros",
  "log_supplement_intake",
  "log_workout",
  "log_lift",
  "set_macro_targets",
  "set_smolov_surplus",
  "log_daily",
  "set_water_bottle",
  "set_water_goal",
  "log_water",
  "manage_compound",
  "query_health_data",
]);

const MODEL = process.env.CLAUDE_MODEL ?? "claude-fable-5";
const MAX_TOOL_ROUNDS = 5;

const tools: Anthropic.Tool[] = [
  {
    name: "update_manual_account",
    description:
      "Set the current value of a manual account (boat, cash, flipping items, etc.). " +
      "Use the account_id from the account list in the system prompt. " +
      "Selling something means setting its account to 0 (or the remaining value).",
    input_schema: {
      type: "object",
      properties: {
        account_id: { type: "string", description: "UUID of the account to update" },
        new_value: { type: "number", description: "New current value in dollars" },
        note: { type: "string", description: "Optional note about why the value changed" },
      },
      required: ["account_id", "new_value"],
    },
  },
  {
    name: "create_task",
    description:
      "Create a to-do task. Tasks should carry the reason the user gave for doing them.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        reason: { type: "string", description: "Why this task matters, in the user's words" },
        priority: { type: "string", enum: ["high", "med", "low"] },
        deadline: {
          type: "string",
          description: "ISO 8601 datetime if the user gave one (interpret in America/New_York)",
        },
      },
      required: ["title", "priority"],
    },
  },
  {
    name: "add_feature_request",
    description: "Record an idea for a new feature of this app (the LifeOS dashboard itself).",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        detail: { type: "string" },
        priority: { type: "string", enum: ["high", "med", "low"] },
      },
      required: ["title"],
    },
  },
  {
    name: "complete_task",
    description:
      "Mark a task as done. Use the task_id from the open-task list in the system prompt. " +
      "This is the only way to clear a task besides rescheduling — tasks cannot be deleted.",
    input_schema: {
      type: "object",
      properties: {
        task_id: { type: "string", description: "UUID of the task to complete" },
      },
      required: ["task_id"],
    },
  },
  {
    name: "log_income",
    description:
      "Record income received (parental allowance, flipping sale proceeds, business income). " +
      "Income counts toward the $10k/month goal. Spending is NOT negative income. " +
      "NEVER use this for friends/parents paying the user back for something he fronted (an IOU): " +
      "that is not income — tell him to file the incoming Venmo/Zelle as 'Friends payback' or " +
      "'Parents payback' in the transaction reviewer and tap Paid on the IOU card. " +
      "When the user sells a flipping item, log the sale here AND zero/update the item's account.",
    input_schema: {
      type: "object",
      properties: {
        amount: { type: "number", description: "Dollars received" },
        source: { type: "string", description: "Where it came from, e.g. 'allowance', 'sold PC'" },
        date: { type: "string", description: "YYYY-MM-DD; omit for today" },
      },
      required: ["amount", "source"],
    },
  },
  {
    name: "sync_plaid_accounts",
    description:
      "Refresh balances and transactions from all linked banks (Amex, Chase, SoFi, Vanguard, etc.). " +
      "Use when the user asks to refresh/check a bank balance or confirm a deposit landed.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "delete_log",
    description:
      "Remove something the user logged by mistake or over-logged: a food entry, a supplement dose, " +
      "a water log, a weight/health metric, a workout, or an income event. Give the kind and the date " +
      "(omit for today) plus a 'match' word from the entry (e.g. food match 'chicken'). If several " +
      "entries match, the tool returns them with ids — ask the user which one, then call again with id. " +
      "Never delete without the user asking to remove/undo something.",
    input_schema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["food", "supplement", "water", "health_metric", "workout", "income"],
        },
        date: { type: "string", description: "YYYY-MM-DD; omit for today" },
        match: { type: "string", description: "Word(s) from the entry to find it" },
        id: { type: "string", description: "Exact entry id from a previous delete_log result" },
      },
      required: ["kind"],
    },
  },
  {
    name: "manage_compound",
    description:
      "Add, change, or retire something on the protocol (compounds/supplements). Categories: " +
      "anabolic (the cycle), supporting (ancillaries/organ support/PCT), supplement, focus " +
      "(modafinil, bromantane). 'Add 250mg test cyp weekly' → name, category=anabolic, dose=250, " +
      "unit=mg, timing='weekly'. Retire with active=false. Matches existing entries by name.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        category: { type: "string", enum: ["anabolic", "supporting", "supplement", "focus"] },
        dose: { type: "number" },
        unit: { type: "string" },
        timing: { type: "string", description: "e.g. 'AM', 'night', 'weekly', 'with food'" },
        instructions: { type: "string" },
        schedule: { type: "string", enum: ["daily", "weekdays"] },
        cycle_weeks_on: { type: "integer" },
        cycle_weeks_off: { type: "integer" },
        cycle_started: { type: "string", description: "YYYY-MM-DD" },
        active: { type: "boolean", description: "false retires it" },
      },
      required: ["name"],
    },
  },
  {
    name: "query_health_data",
    description:
      "Pull the FULL health record on demand — use it whenever a question goes beyond the snapshot in the " +
      "system prompt: every Oura night ever recorded (with averages), all vitals (optionally one type), " +
      "every blood panel with a side-by-side comparison of markers across panel dates (compare_by_marker), " +
      "all DEXA scans, food/macros, water per day, workouts, gym sets, supplement intake + protocol, daily log. " +
      "Narrow with from/to (YYYY-MM-DD), type (vitals), panel_dates and markers (labs). Results are compact JSON.",
    input_schema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["oura", "vitals", "labs", "dexa", "food", "water", "workouts", "lifts", "supplements", "daily_log"],
        },
        from: { type: "string", description: "YYYY-MM-DD (inclusive)" },
        to: { type: "string", description: "YYYY-MM-DD (inclusive)" },
        type: { type: "string", description: "vitals only: weight, resting_hr, blood_pressure_sys_left, …" },
        panel_dates: { type: "array", items: { type: "string" }, description: "labs only: which panel dates to load/compare; omit for all" },
        markers: { type: "array", items: { type: "string" }, description: "labs only: marker name filters, e.g. ['testosterone','estradiol','hematocrit']" },
      },
      required: ["kind"],
    },
  },
  {
    name: "set_coach_email",
    description:
      "OWNER ONLY. Register (or replace) the coach's login email so that account can see and " +
      "manage the owner's health data. Pass an empty email to revoke.",
    input_schema: {
      type: "object",
      properties: { email: { type: "string" } },
      required: ["email"],
    },
  },
  {
    name: "log_health_metric",
    description:
      "Log a body metric: weight (lb), blood pressure, resting heart rate, etc. 'Weighed 178 " +
      "this morning' → type=weight, value=178, unit=lb. Blood pressure is per arm: '122 over 67 " +
      "on my left arm' → two calls, blood_pressure_sys_left=122 and blood_pressure_dia_left=67. " +
      "If no arm is stated, use the un-suffixed types.",
    input_schema: {
      type: "object",
      properties: {
        type: {
          type: "string",
          enum: [
            "weight",
            "blood_pressure_sys",
            "blood_pressure_dia",
            "blood_pressure_sys_left",
            "blood_pressure_dia_left",
            "blood_pressure_sys_right",
            "blood_pressure_dia_right",
            "resting_hr",
            "body_temp",
            "other",
          ],
        },
        value: { type: "number" },
        unit: { type: "string", description: "lb, mmHg, bpm, F, etc." },
        date: { type: "string", description: "YYYY-MM-DD; omit for today" },
      },
      required: ["type", "value", "unit"],
    },
  },
  {
    name: "log_food",
    description:
      "PREFERRED way to log eating. The user describes food ('300g potatoes and two eggs', " +
      "'chipotle bowl with double chicken') and YOU estimate the nutrition. Fill in your best " +
      "estimates for macros AND micronutrients. Daily macro totals update automatically. " +
      "Log each meal/dictation as its own call.",
    input_schema: {
      type: "object",
      properties: {
        description: { type: "string", description: "The food as the user described it" },
        protein_g: { type: "number" },
        carbs_g: { type: "number" },
        fat_g: { type: "number" },
        calories: { type: "number" },
        micros: {
          type: "object",
          description:
            "Estimated micronutrients, numeric values with unit-suffixed keys: fiber_g, sodium_mg, " +
            "potassium_mg, calcium_mg, iron_mg, magnesium_mg, zinc_mg, vitamin_a_mcg, vitamin_c_mg, " +
            "vitamin_d_mcg, vitamin_e_mg, vitamin_k_mcg, vitamin_b6_mg, vitamin_b12_mcg, folate_mcg, " +
            "selenium_mcg, choline_mg, omega3_g. Include every one this food meaningfully provides — " +
            "the Food tab tracks all of them against daily targets.",
        },
        date: { type: "string", description: "YYYY-MM-DD; omit for today" },
      },
      required: ["description", "protein_g", "carbs_g", "fat_g", "calories"],
    },
  },
  {
    name: "log_macros",
    description:
      "Log the day's macros. 'Logged 180 protein, 220 carbs, 60 fat' → one call. " +
      "Upserts per day, so a second call the same day overwrites.",
    input_schema: {
      type: "object",
      properties: {
        protein_g: { type: "number" },
        carbs_g: { type: "number" },
        fat_g: { type: "number" },
        calories: { type: "number", description: "Omit to auto-compute (4/4/9)" },
        date: { type: "string", description: "YYYY-MM-DD; omit for today" },
      },
      required: [],
    },
  },
  {
    name: "log_supplement_intake",
    description:
      "Log that the user took a compound or supplement ('took bromantane and my ibutamoren'). " +
      "One call per compound. Matches by name against their stack (Ibutamoren, Bromantane, " +
      "Modafinil, Accutane, Minoxidil, Magnesium L-Threonate, Glycine, Fish Oil). " +
      "'my peptide'/'MK' = Ibutamoren.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Compound/supplement name as best matched" },
        dose: { type: "number", description: "Only if the user stated a non-default dose" },
        unit: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD; omit for today" },
      },
      required: ["name"],
    },
  },
  {
    name: "log_workout",
    description: "Log a workout: 'hit push day', 'ran 3 miles', etc.",
    input_schema: {
      type: "object",
      properties: {
        type: { type: "string", description: "push, pull, legs, run, swim, ..." },
        detail: { type: "string", description: "Anything extra the user said" },
        date: { type: "string", description: "YYYY-MM-DD; omit for today" },
      },
      required: ["type"],
    },
  },
  {
    name: "log_lift",
    description:
      "Check off one set mid-lift: 'bench 185 for 8', 'incline press 70s for 10' (dumbbells → " +
      "70), 'pull-ups, 12 bodyweight' (weight 0). Matches against the gym routine and logs the " +
      "next set for that exercise today.",
    input_schema: {
      type: "object",
      properties: {
        exercise: { type: "string", description: "Exercise name as said; matched fuzzily against the routine" },
        weight: { type: "number", description: "Load in lb; 0 for bodyweight" },
        reps: { type: "number", description: "Reps completed" },
        set_number: { type: "number", description: "Explicit set number; omit to auto-append" },
        date: { type: "string", description: "YYYY-MM-DD; omit for today" },
      },
      required: ["exercise", "weight", "reps"],
    },
  },
  {
    name: "set_macro_targets",
    description:
      "Change the daily macro targets the Food bars fill toward: 'set my calorie goal to 3000', " +
      "'bump protein to 180', 'carbs 350, fat 80'. Only the named macros change; the rest keep " +
      "their current values (protein defaults to 1 g per lb bodyweight, calories 2800, carbs " +
      "300 g, fat 90 g). The Smolov surplus (+400 kcal) stacks on top while that mode runs " +
      "(toggle it with set_smolov_surplus). reset=true returns everything to defaults.",
    input_schema: {
      type: "object",
      properties: {
        calories: { type: "number", description: "Daily kcal target" },
        protein_g: { type: "number" },
        carbs_g: { type: "number" },
        fat_g: { type: "number" },
        reset: { type: "boolean", description: "true → clear all overrides back to defaults" },
      },
      required: [],
    },
  },
  {
    name: "set_smolov_surplus",
    description:
      "Turn the Smolov +400 kcal food surplus on or off WITHOUT exiting the program " +
      "('turn off the smolov surplus', 'stop the extra calories'). Only works while " +
      "Smolov mode is active.",
    input_schema: {
      type: "object",
      properties: {
        on: { type: "boolean", description: "true = surplus applies, false = maintenance targets" },
      },
      required: ["on"],
    },
  },
  {
    name: "log_daily",
    description:
      "Daily-log entries that feed the correlation charts: 'had a few drinks last night' → " +
      "drank_alcohol=true, drinks if stated, date = the night it happened. 'Sober yesterday' → " +
      "drank_alcohol=false. Free-form observations go in notes.",
    input_schema: {
      type: "object",
      properties: {
        drank_alcohol: { type: "boolean" },
        drinks: { type: "number", description: "Number of drinks if stated" },
        notes: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD the log is about; omit for today" },
      },
      required: [],
    },
  },
  {
    name: "set_water_bottle",
    description:
      "Save the size of the user's water bottle ('my bottle is 32 ounces' / 'my bottle is a liter' " +
      "→ convert to fl oz). Future 'finished a bottle' logs count this many ounces.",
    input_schema: {
      type: "object",
      properties: {
        size_oz: { type: "number", description: "Bottle size in fluid ounces" },
      },
      required: ["size_oz"],
    },
  },
  {
    name: "set_water_goal",
    description:
      "Save the user's daily water goal ('I want to drink a gallon a day' → 128 oz).",
    input_schema: {
      type: "object",
      properties: {
        goal_oz: { type: "number", description: "Daily goal in fluid ounces" },
      },
      required: ["goal_oz"],
    },
  },
  {
    name: "log_water",
    description:
      "Log water drunk. 'Finished a bottle' / 'just killed my water bottle' → one bottle (the " +
      "default). 'Drank two bottles' → bottles=2. 'Had a glass of water, maybe 12 oz' → oz=12. " +
      "Counts toward the daily goal and the pace nags.",
    input_schema: {
      type: "object",
      properties: {
        bottles: { type: "number", description: "How many bottles (default 1 when oz omitted)" },
        oz: { type: "number", description: "Explicit fluid ounces, for non-bottle amounts" },
        date: { type: "string", description: "YYYY-MM-DD; omit for today" },
      },
      required: [],
    },
  },
  {
    name: "set_task_commitment",
    description:
      "Lock a spoken promise onto a task: 'I'll do it Saturday by 5' → committed_for that datetime. " +
      "A commitment can't be silently dismissed — the nag engine escalates until the task is " +
      "completed or rescheduled, and missing the time is recorded against the kept-commitment rate.",
    input_schema: {
      type: "object",
      properties: {
        task_id: { type: "string", description: "UUID from the open-task list" },
        committed_for: {
          type: "string",
          description: "ISO 8601 datetime of the promise (interpret in America/New_York)",
        },
      },
      required: ["task_id", "committed_for"],
    },
  },
  {
    name: "reschedule_task",
    description:
      "Move a task's committed time to a new one ('push the dresser listing to tomorrow night'). " +
      "The user MUST name a new time — rescheduling without one is not allowed. If the old " +
      "committed time already passed, the miss stays on the record.",
    input_schema: {
      type: "object",
      properties: {
        task_id: { type: "string", description: "UUID from the open-task list" },
        new_time: {
          type: "string",
          description: "ISO 8601 datetime of the new promise (interpret in America/New_York)",
        },
      },
      required: ["task_id", "new_time"],
    },
  },
  {
    name: "set_earmark",
    description:
      "Set aside money that's committed but not yet withdrawn (e.g. 'I mailed the rent check, earmark 3100'). " +
      "Creates/updates a liability 'Earmarked: {label}' so net worth excludes the money while it sits in checking. " +
      "Auto-clears when a matching withdrawal posts. Setting amount to 0 clears it manually.",
    input_schema: {
      type: "object",
      properties: {
        label: { type: "string", description: "Short label, e.g. 'Rent check'" },
        amount: { type: "number", description: "Dollars committed (0 to clear)" },
        match_pattern: {
          type: "string",
          description: "Word to match in the clearing withdrawal (default 'check')",
        },
      },
      required: ["label", "amount"],
    },
  },
];

type Admin = ReturnType<typeof createAdminClient>;

async function runTool(
  admin: Admin,
  userId: string,
  name: string,
  input: Record<string, unknown>
): Promise<string> {
  if (name === "update_manual_account") {
    const accountId = String(input.account_id ?? "");
    const newValue = Number(input.new_value);
    if (!accountId || !Number.isFinite(newValue)) {
      return JSON.stringify({ error: "account_id and numeric new_value are required" });
    }
    const { data: account, error: findErr } = await admin
      .from("accounts")
      .select("id, name, source, current_value")
      .eq("user_id", userId)
      .eq("id", accountId)
      .single();
    if (findErr || !account) return JSON.stringify({ error: "Account not found" });
    if (account.source !== "manual") {
      return JSON.stringify({
        error: `Account "${account.name}" is ${account.source}-sourced and cannot be set manually`,
      });
    }
    const { error: updateErr } = await admin
      .from("accounts")
      .update({ current_value: newValue, last_updated: new Date().toISOString() })
      .eq("id", account.id);
    if (updateErr) return JSON.stringify({ error: updateErr.message });
    await admin.from("account_snapshots").insert({
      user_id: userId,
      account_id: account.id,
      value: newValue,
    });
    const totals = await currentNetWorth(admin, userId);
    return JSON.stringify({
      ok: true,
      account: account.name,
      previous_value: account.current_value,
      new_value: newValue,
      net_worth: totals.netWorth,
      note: input.note ?? null,
    });
  }

  if (name === "create_task") {
    const { data, error } = await admin
      .from("tasks")
      .insert({
        user_id: userId,
        title: String(input.title ?? "").slice(0, 500),
        reason: input.reason ? String(input.reason) : null,
        priority: ["high", "med", "low"].includes(String(input.priority))
          ? String(input.priority)
          : "med",
        deadline: input.deadline ? new Date(String(input.deadline)).toISOString() : null,
      })
      .select("id, title, priority")
      .single();
    if (error) return JSON.stringify({ error: error.message });
    return JSON.stringify({ ok: true, task: data });
  }

  if (name === "add_feature_request") {
    const { data, error } = await admin
      .from("feature_requests")
      .insert({
        user_id: userId,
        title: String(input.title ?? "").slice(0, 500),
        detail: input.detail ? String(input.detail) : null,
        priority: ["high", "med", "low"].includes(String(input.priority))
          ? String(input.priority)
          : "med",
      })
      .select("id, title")
      .single();
    if (error) return JSON.stringify({ error: error.message });
    return JSON.stringify({ ok: true, feature_request: data });
  }

  if (name === "complete_task") {
    const taskId = String(input.task_id ?? "");
    const nowIso = new Date().toISOString();
    const { data, error } = await admin
      .from("tasks")
      .update({ status: "done", completed_at: nowIso })
      .eq("user_id", userId)
      .eq("id", taskId)
      .select("id, title")
      .single();
    if (error || !data) return JSON.stringify({ error: "Task not found" });

    // Resolve any open promise: done before the committed time = kept.
    const { data: commits } = await admin
      .from("task_commitments")
      .select("id, committed_for")
      .eq("user_id", userId)
      .eq("task_id", taskId)
      .eq("status", "active");
    let kept: boolean | null = null;
    for (const c of commits ?? []) {
      kept = nowIso <= new Date(c.committed_for).toISOString();
      await admin
        .from("task_commitments")
        .update({ status: kept ? "kept" : "missed", resolved_at: nowIso })
        .eq("id", c.id);
    }
    await admin
      .from("nag_state")
      .delete()
      .eq("user_id", userId)
      .eq("kind", "task")
      .eq("target_key", taskId);
    return JSON.stringify({ ok: true, completed: data.title, commitment_kept: kept });
  }

  if (name === "set_task_commitment" || name === "reschedule_task") {
    const taskId = String(input.task_id ?? "");
    const timeRaw = String(input.committed_for ?? input.new_time ?? "");
    const committedFor = timeRaw ? new Date(timeRaw) : null;
    if (!taskId || !committedFor || Number.isNaN(committedFor.getTime())) {
      return JSON.stringify({ error: "task_id and a valid datetime are required" });
    }
    if (committedFor.getTime() < Date.now()) {
      return JSON.stringify({ error: "Committed time is in the past — ask for a future time" });
    }
    const { data: task } = await admin
      .from("tasks")
      .select("id, title, status")
      .eq("user_id", userId)
      .eq("id", taskId)
      .single();
    if (!task || task.status === "done") return JSON.stringify({ error: "Open task not found" });

    const nowIso = new Date().toISOString();
    // Replace any existing active promise. If its time already passed, the
    // miss stays on the record; otherwise it was moved in time — neutral.
    const { data: existing } = await admin
      .from("task_commitments")
      .select("id, committed_for")
      .eq("user_id", userId)
      .eq("task_id", taskId)
      .eq("status", "active");
    for (const c of existing ?? []) {
      const past = new Date(c.committed_for).toISOString() < nowIso;
      await admin
        .from("task_commitments")
        .update({ status: past ? "missed" : "rescheduled", resolved_at: nowIso })
        .eq("id", c.id);
    }
    const { error } = await admin.from("task_commitments").insert({
      user_id: userId,
      task_id: taskId,
      committed_for: committedFor.toISOString(),
    });
    if (error) return JSON.stringify({ error: error.message });
    await admin
      .from("tasks")
      .update({ status: "committed", deadline: committedFor.toISOString() })
      .eq("id", taskId);
    // Fresh promise resets the escalation clock.
    await admin
      .from("nag_state")
      .delete()
      .eq("user_id", userId)
      .eq("kind", "task")
      .eq("target_key", taskId);
    return JSON.stringify({
      ok: true,
      task: task.title,
      committed_for: committedFor.toISOString(),
      note: "Nags escalate until completed or rescheduled; missing the time is recorded.",
    });
  }

  if (name === "set_water_bottle" || name === "set_water_goal") {
    const key = name === "set_water_bottle" ? "water_bottle_oz" : "water_goal_oz";
    const oz = Number(input.size_oz ?? input.goal_oz);
    if (!Number.isFinite(oz) || oz <= 0 || oz > 400) {
      return JSON.stringify({ error: "a sane fluid-ounce value is required" });
    }
    const { error } = await admin.from("user_settings").upsert(
      { user_id: userId, key, value: oz, updated_at: new Date().toISOString() },
      { onConflict: "user_id,key" }
    );
    if (error) return JSON.stringify({ error: error.message });
    return JSON.stringify({ ok: true, [key]: oz });
  }

  if (name === "log_water") {
    const water = await getWaterState(admin, userId);
    const explicitOz = Number(input.oz);
    const bottles = Number(input.bottles ?? 1);
    let amount: number | null = null;
    if (Number.isFinite(explicitOz) && explicitOz > 0) amount = explicitOz;
    else if (water.bottleOz && Number.isFinite(bottles) && bottles > 0)
      amount = water.bottleOz * bottles;
    if (!amount) {
      return JSON.stringify({
        error:
          "No bottle size on file — ask what size their bottle is, then call set_water_bottle first",
      });
    }
    const date =
      typeof input.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.date)
        ? input.date
        : suppToday();
    const { error } = await admin.from("water_intake").insert({
      user_id: userId,
      date,
      amount_oz: amount,
      label: Number.isFinite(explicitOz) && explicitOz > 0 ? null : "bottle",
    });
    if (error) return JSON.stringify({ error: error.message });
    const total = water.consumedOz + (date === suppToday() ? amount : 0);
    return JSON.stringify({
      ok: true,
      added_oz: amount,
      today_total_oz: total,
      goal_oz: water.goalOz,
      remaining_oz: water.goalOz ? Math.max(0, water.goalOz - total) : null,
      remaining_bottles:
        water.goalOz && water.bottleOz
          ? Math.max(0, Math.ceil((water.goalOz - total) / water.bottleOz))
          : null,
    });
  }

  if (name === "log_income") {
    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return JSON.stringify({ error: "amount must be a positive number" });
    }
    const date =
      typeof input.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.date)
        ? input.date
        : new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    const { error } = await admin.from("income_events").insert({
      user_id: userId,
      date,
      amount,
      source: String(input.source ?? "unknown").slice(0, 200),
    });
    if (error) return JSON.stringify({ error: error.message });
    const { data: monthRows } = await admin
      .from("income_events")
      .select("amount")
      .eq("user_id", userId)
      .gte("date", date.slice(0, 7) + "-01");
    const monthTotal = (monthRows ?? []).reduce((s, r) => s + Number(r.amount), 0);
    return JSON.stringify({ ok: true, amount, date, month_total: monthTotal });
  }

  if (name === "sync_plaid_accounts") {
    const { syncAllItems } = await import("@/lib/plaid");
    const results = await syncAllItems(admin, userId);
    if (results.length === 0) {
      return JSON.stringify({ error: "No banks linked yet — connect them on the dashboard first" });
    }
    return JSON.stringify({ ok: true, results });
  }

  const todayET = () =>
    new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const dateOr = (v: unknown) =>
    typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : todayET();

  if (name === "set_macro_targets") {
    if (input.reset === true) {
      await admin.from("user_settings").delete().eq("user_id", userId).eq("key", "macro_targets");
      return JSON.stringify({ ok: true, reset: true });
    }
    const { data: existing } = await admin
      .from("user_settings")
      .select("value")
      .eq("user_id", userId)
      .eq("key", "macro_targets")
      .maybeSingle();
    const current = (existing?.value ?? {}) as Record<string, number>;
    const next: Record<string, number> = { ...current };
    for (const k of ["calories", "protein_g", "carbs_g", "fat_g"] as const) {
      const v = Number(input[k]);
      if (Number.isFinite(v) && v > 0) next[k] = v;
    }
    if (!Object.keys(next).length) {
      return JSON.stringify({ error: "name at least one target (calories/protein_g/carbs_g/fat_g)" });
    }
    const { error } = await admin
      .from("user_settings")
      .upsert({ user_id: userId, key: "macro_targets", value: next }, { onConflict: "user_id,key" });
    if (error) return JSON.stringify({ error: error.message });
    return JSON.stringify({ ok: true, targets: next });
  }

  if (name === "set_smolov_surplus") {
    const on = input.on === true;
    const { data: row } = await admin
      .from("user_settings")
      .select("value")
      .eq("user_id", userId)
      .eq("key", "smolov")
      .maybeSingle();
    if (!row?.value) return JSON.stringify({ error: "Smolov mode is not active" });
    const { error } = await admin
      .from("user_settings")
      .update({ value: { ...(row.value as object), surplus_off: !on } })
      .eq("user_id", userId)
      .eq("key", "smolov");
    if (error) return JSON.stringify({ error: error.message });
    return JSON.stringify({
      ok: true,
      surplus_on: on,
      note: on ? "+400 kcal target restored" : "Food targets back to maintenance; program continues",
    });
  }

  if (name === "log_daily") {
    const date = dateOr(input.date);
    const { data: existing } = await admin
      .from("daily_log")
      .select("drank_alcohol, drinks, notes")
      .eq("user_id", userId)
      .eq("date", date)
      .maybeSingle();
    const { error } = await admin.from("daily_log").upsert(
      {
        user_id: userId,
        date,
        drank_alcohol:
          typeof input.drank_alcohol === "boolean"
            ? input.drank_alcohol
            : existing?.drank_alcohol ?? null,
        drinks: Number.isFinite(Number(input.drinks)) ? Number(input.drinks) : existing?.drinks ?? null,
        notes: input.notes
          ? [existing?.notes, String(input.notes)].filter(Boolean).join(" · ")
          : existing?.notes ?? null,
      },
      { onConflict: "user_id,date" }
    );
    if (error) return JSON.stringify({ error: error.message });
    return JSON.stringify({ ok: true, date });
  }

  if (name === "log_health_metric") {
    const value = Number(input.value);
    if (!Number.isFinite(value)) return JSON.stringify({ error: "numeric value required" });
    const { error } = await admin.from("health_metrics").insert({
      user_id: userId,
      type: String(input.type ?? "other"),
      value,
      unit: String(input.unit ?? ""),
      date: dateOr(input.date),
    });
    if (error) return JSON.stringify({ error: error.message });
    return JSON.stringify({ ok: true, type: input.type, value, unit: input.unit });
  }

  if (name === "log_food") {
    const date = dateOr(input.date);
    const micros =
      input.micros && typeof input.micros === "object"
        ? Object.fromEntries(
            Object.entries(input.micros as Record<string, unknown>)
              .filter(([, v]) => Number.isFinite(Number(v)))
              .map(([k, v]) => [k, Number(v)])
          )
        : {};
    const { error } = await admin.from("food_logs").insert({
      user_id: userId,
      date,
      description: String(input.description ?? "").slice(0, 1000),
      protein_g: Number(input.protein_g) || 0,
      carbs_g: Number(input.carbs_g) || 0,
      fat_g: Number(input.fat_g) || 0,
      calories: Number(input.calories) || 0,
      micros,
    });
    if (error) return JSON.stringify({ error: error.message });

    // Recompute the day's macro totals from all food logs
    const { data: dayLogs } = await admin
      .from("food_logs")
      .select("protein_g, carbs_g, fat_g, calories")
      .eq("user_id", userId)
      .eq("date", date);
    const totals = (dayLogs ?? []).reduce(
      (a, l) => ({
        protein_g: a.protein_g + Number(l.protein_g ?? 0),
        carbs_g: a.carbs_g + Number(l.carbs_g ?? 0),
        fat_g: a.fat_g + Number(l.fat_g ?? 0),
        calories: a.calories + Number(l.calories ?? 0),
      }),
      { protein_g: 0, carbs_g: 0, fat_g: 0, calories: 0 }
    );
    await admin.from("macros").upsert({ user_id: userId, date, ...totals }, { onConflict: "user_id,date" });
    return JSON.stringify({ ok: true, logged: input.description, day_totals: totals });
  }

  if (name === "log_macros") {
    const p = input.protein_g == null ? null : Number(input.protein_g);
    const cb = input.carbs_g == null ? null : Number(input.carbs_g);
    const f = input.fat_g == null ? null : Number(input.fat_g);
    const cal =
      input.calories != null
        ? Number(input.calories)
        : p != null && cb != null && f != null
          ? p * 4 + cb * 4 + f * 9
          : null;
    const { error } = await admin.from("macros").upsert(
      {
        user_id: userId,
        date: dateOr(input.date),
        protein_g: p,
        carbs_g: cb,
        fat_g: f,
        calories: cal,
      },
      { onConflict: "user_id,date" }
    );
    if (error) return JSON.stringify({ error: error.message });
    return JSON.stringify({ ok: true, protein_g: p, carbs_g: cb, fat_g: f, calories: cal });
  }

  if (name === "log_supplement_intake") {
    const query = String(input.name ?? "").trim();
    if (!query) return JSON.stringify({ error: "name required" });
    const { data: matches } = await admin
      .from("compounds")
      .select("id, name, dose, unit")
      .eq("user_id", userId)
      .ilike("name", `%${query.split(/[\s(]/)[0]}%`)
      .limit(2);
    const compound = matches?.[0];
    if (!compound) {
      return JSON.stringify({
        error: `No compound matching "${query}" in the stack — add it first or check the name`,
      });
    }
    const { error } = await admin.from("supplement_intake").insert({
      user_id: userId,
      compound_id: compound.id,
      date: dateOr(input.date),
      dose: input.dose != null ? Number(input.dose) : compound.dose,
      unit: input.unit ? String(input.unit) : compound.unit,
    });
    if (error) return JSON.stringify({ error: error.message });
    return JSON.stringify({ ok: true, logged: compound.name });
  }

  if (name === "log_workout") {
    const { error } = await admin.from("workouts").insert({
      user_id: userId,
      date: dateOr(input.date),
      type: String(input.type ?? "workout").slice(0, 100),
      detail: input.detail ? String(input.detail) : null,
    });
    if (error) return JSON.stringify({ error: error.message });
    return JSON.stringify({ ok: true, type: input.type });
  }

  if (name === "log_lift") {
    const query = String(input.exercise ?? "").trim();
    const weight = Number(input.weight);
    const reps = Number(input.reps);
    if (!query || !Number.isFinite(weight) || weight < 0 || !Number.isInteger(reps) || reps < 1) {
      return JSON.stringify({ error: "exercise, weight (>= 0), and reps (>= 1) required" });
    }
    // Full-phrase match first, then loosen to the first word ("bench" → "Bench Press").
    let { data: matches } = await admin
      .from("gym_exercises")
      .select("id, day_id, name, target_sets, rep_high")
      .eq("user_id", userId)
      .eq("active", true)
      .ilike("name", `%${query}%`)
      .limit(2);
    if (!matches?.length) {
      ({ data: matches } = await admin
        .from("gym_exercises")
        .select("id, day_id, name, target_sets, rep_high")
        .eq("user_id", userId)
        .eq("active", true)
        .ilike("name", `%${query.split(/[\s(]/)[0]}%`)
        .limit(2));
    }
    const exercise = matches?.[0];
    if (!exercise) {
      return JSON.stringify({
        error: `No exercise matching "${query}" in the routine — import/update the routine on the Gym page first`,
      });
    }
    const date = dateOr(input.date);
    const { data: existing } = await admin
      .from("gym_sets")
      .select("set_number, weight, reps")
      .eq("user_id", userId)
      .eq("exercise_id", exercise.id)
      .eq("date", date)
      .order("set_number");
    const setNumber = Number.isInteger(Number(input.set_number))
      ? Number(input.set_number)
      : (existing?.length ?? 0) + 1;
    const { error } = await admin.from("gym_sets").upsert(
      { user_id: userId, exercise_id: exercise.id, date, set_number: setNumber, weight, reps },
      { onConflict: "user_id,exercise_id,date,set_number" }
    );
    if (error) return JSON.stringify({ error: error.message });
    // First set of the day also pins today's session to this exercise's split day.
    await admin
      .from("gym_sessions")
      .upsert({ user_id: userId, date, day_id: exercise.day_id }, { onConflict: "user_id,date" })
      .select("id");
    // Last-session context so the confirmation can talk progressive overload.
    const { data: prior } = await admin
      .from("gym_sets")
      .select("date, weight, reps")
      .eq("user_id", userId)
      .eq("exercise_id", exercise.id)
      .lt("date", date)
      .order("date", { ascending: false })
      .order("set_number")
      .limit(8);
    const lastDate = prior?.[0]?.date;
    const lastTime = (prior ?? [])
      .filter((s) => s.date === lastDate)
      .map((s) => `${Number(s.weight)}×${s.reps}`)
      .join(", ");
    return JSON.stringify({
      ok: true,
      exercise: exercise.name,
      set_number: setNumber,
      logged: `${weight}×${reps}`,
      sets_done_today: (existing?.length ?? 0) + (Number.isInteger(Number(input.set_number)) ? 0 : 1),
      target_sets: exercise.target_sets,
      last_session: lastTime || "first time",
    });
  }

  if (name === "set_earmark") {
    const amount = Number(input.amount);
    const label = String(input.label ?? "").trim().slice(0, 100);
    if (!label || !Number.isFinite(amount) || amount < 0) {
      return JSON.stringify({ error: "label and non-negative amount required" });
    }
    const accountName = label.toLowerCase().startsWith("earmarked")
      ? label
      : `Earmarked: ${label}`;
    // Preserve the recurring flag + clear history on re-arm (a previous
    // version wiped them, which silently disabled the monthly rent re-arm).
    const { data: existing } = await admin
      .from("accounts")
      .select("metadata")
      .eq("user_id", userId)
      .eq("name", accountName)
      .maybeSingle();
    const prior = (existing?.metadata ?? {}) as {
      auto_clear?: Record<string, unknown>;
      cleared_history?: { cleared_at: string; cleared_by: string }[];
    } & Record<string, unknown>;
    const isRent = /rent/i.test(label);
    const metadata =
      amount > 0
        ? {
            ...prior,
            auto_clear: {
              ...(prior.auto_clear ?? {}),
              pattern: String(input.match_pattern ?? prior.auto_clear?.pattern ?? "check"),
              amount,
              tolerance: 5,
              category: isRent ? "Rent" : (prior.auto_clear?.category ?? null),
              recur: prior.auto_clear?.recur ?? (isRent ? "monthly" : undefined),
            },
            cleared_at: undefined,
          }
        : {
            // Zeroed by hand = cleared this cycle; keep auto_clear so it re-arms.
            ...prior,
            cleared_at: new Date().toISOString(),
            cleared_history: [
              ...(prior.cleared_history ?? []),
              { cleared_at: new Date().toISOString(), cleared_by: "owner" },
            ],
          };
    const { data: acct, error } = await admin
      .from("accounts")
      .upsert(
        {
          user_id: userId,
          name: accountName,
          type: "liability",
          source: "manual",
          current_value: amount,
          metadata,
          last_updated: new Date().toISOString(),
        },
        { onConflict: "user_id,name" }
      )
      .select("id")
      .single();
    if (error || !acct) return JSON.stringify({ error: error?.message ?? "upsert failed" });
    await admin
      .from("account_snapshots")
      .insert({ user_id: userId, account_id: acct.id, value: amount });
    const totals = await currentNetWorth(admin, userId);
    return JSON.stringify({ ok: true, earmark: accountName, amount, net_worth: totals.netWorth });
  }

  if (name === "delete_log") {
    return deleteLog(admin, userId, input);
  }

  if (name === "query_health_data") {
    const { queryHealth } = await import("@/lib/health-query");
    return queryHealth(admin, userId, {
      kind: String(input.kind ?? "") as import("@/lib/health-query").HealthQueryKind,
      from: typeof input.from === "string" ? input.from : undefined,
      to: typeof input.to === "string" ? input.to : undefined,
      type: typeof input.type === "string" ? input.type : undefined,
      panel_dates: Array.isArray(input.panel_dates) ? input.panel_dates.map(String) : undefined,
      markers: Array.isArray(input.markers) ? input.markers.map(String) : undefined,
    });
  }

  if (name === "manage_compound") {
    const nm = String(input.name ?? "").trim().slice(0, 120);
    if (!nm) return JSON.stringify({ error: "name required" });
    const { data: existing } = await admin
      .from("compounds")
      .select("*")
      .eq("user_id", userId)
      .ilike("name", nm)
      .maybeSingle();
    const category = String(input.category ?? existing?.category ?? "supplement");
    const row = {
      user_id: userId,
      name: existing?.name ?? nm,
      kind: category === "supplement" ? "supplement" : "compound",
      category,
      dose: input.dose != null ? Number(input.dose) : existing?.dose ?? null,
      unit: input.unit != null ? String(input.unit) : existing?.unit ?? null,
      timing: input.timing != null ? String(input.timing) : existing?.timing ?? null,
      instructions: input.instructions != null ? String(input.instructions) : existing?.instructions ?? null,
      schedule: input.schedule === "weekdays" ? "weekdays" : input.schedule === "daily" ? "daily" : existing?.schedule ?? "daily",
      cycle_weeks_on: input.cycle_weeks_on != null ? Number(input.cycle_weeks_on) : existing?.cycle_weeks_on ?? null,
      cycle_weeks_off: input.cycle_weeks_off != null ? Number(input.cycle_weeks_off) : existing?.cycle_weeks_off ?? null,
      cycle_started: typeof input.cycle_started === "string" ? input.cycle_started : existing?.cycle_started ?? null,
      active: input.active === false ? false : true,
    };
    const { data, error } = await admin
      .from("compounds")
      .upsert(row, { onConflict: "user_id,name" })
      .select("name, category, dose, unit, timing, active")
      .single();
    if (error) return JSON.stringify({ error: error.message });
    return JSON.stringify({ ok: true, compound: data, was: existing ? "updated" : "added" });
  }

  if (name === "set_coach_email") {
    const email = String(input.email ?? "").trim().toLowerCase();
    await admin.from("app_roles").delete().eq("role", "coach");
    if (!email) return JSON.stringify({ ok: true, coach: null, note: "coach access revoked" });
    const { error } = await admin.from("app_roles").upsert({ email, role: "coach" }, { onConflict: "email" });
    if (error) return JSON.stringify({ error: error.message });
    return JSON.stringify({
      ok: true,
      coach: email,
      note: "That email can now sign in and will see health pages only. The account itself must exist in Supabase Auth.",
    });
  }

  return JSON.stringify({ error: `Unknown tool: ${name}` });
}

// Remove a logged entry (food / supplement / water / health metric / workout /
// income). Finds candidates by date + match; deletes only when exactly one
// matches or an id is given. Food deletions recompute the day's macro totals.
async function deleteLog(admin: Admin, userId: string, input: Record<string, unknown>) {
  const kind = String(input.kind ?? "");
  const date =
    typeof input.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.date)
      ? input.date
      : new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const match = String(input.match ?? "").trim().toLowerCase();
  const id = typeof input.id === "string" ? input.id : "";
  const spec: Record<
    string,
    { table: string; label: (r: Record<string, unknown>) => string; dateCol?: string }
  > = {
    food: { table: "food_logs", label: (r) => `${r.description} (${r.calories ?? 0} kcal)` },
    water: { table: "water_intake", label: (r) => `${r.amount_oz} oz${r.label ? ` ${r.label}` : ""}` },
    health_metric: { table: "health_metrics", label: (r) => `${r.type} ${r.value} ${r.unit ?? ""}` },
    workout: { table: "workouts", label: (r) => `${r.type}${r.detail ? ` — ${r.detail}` : ""}` },
    income: { table: "income_events", label: (r) => `$${r.amount} ${r.source ?? ""}` },
    supplement: { table: "supplement_intake", label: (r) => `${r.compound_name ?? "?"} ${r.dose ?? ""}${r.unit ?? ""}` },
  };
  const s = spec[kind];
  if (!s) return JSON.stringify({ error: `kind must be one of ${Object.keys(spec).join(", ")}` });

  let rows: Record<string, unknown>[] = [];
  if (kind === "supplement") {
    const { data } = await admin
      .from("supplement_intake")
      .select("id, date, dose, unit, created_at, compounds(name)")
      .eq("user_id", userId)
      .eq("date", date)
      .order("created_at", { ascending: false });
    rows = (data ?? []).map((r) => ({
      ...r,
      compound_name: (r as { compounds?: { name?: string } | { name?: string }[] }).compounds
        ? Array.isArray((r as { compounds?: unknown }).compounds)
          ? ((r as { compounds: { name?: string }[] }).compounds[0]?.name ?? "")
          : ((r as { compounds: { name?: string } }).compounds.name ?? "")
        : "",
    }));
  } else {
    const { data } = await admin
      .from(s.table)
      .select("*")
      .eq("user_id", userId)
      .eq("date", date)
      .order("created_at", { ascending: false });
    rows = (data ?? []) as Record<string, unknown>[];
  }
  let candidates = id ? rows.filter((r) => r.id === id) : rows;
  if (!id && match) candidates = candidates.filter((r) => s.label(r).toLowerCase().includes(match));
  if (candidates.length === 0) {
    return JSON.stringify({
      error: `Nothing matching on ${date}`,
      entries_that_day: rows.map((r) => ({ id: r.id, entry: s.label(r) })),
    });
  }
  if (candidates.length > 1) {
    return JSON.stringify({
      error: "More than one entry matches — ask which, then call again with its id",
      candidates: candidates.map((r) => ({ id: r.id, entry: s.label(r) })),
    });
  }
  const target = candidates[0];
  const { error } = await admin.from(s.table).delete().eq("user_id", userId).eq("id", target.id as string);
  if (error) return JSON.stringify({ error: error.message });

  let dayTotals: Record<string, number> | null = null;
  if (kind === "food") {
    const { data: dayLogs } = await admin
      .from("food_logs")
      .select("protein_g, carbs_g, fat_g, calories")
      .eq("user_id", userId)
      .eq("date", date);
    dayTotals = (dayLogs ?? []).reduce(
      (a, l) => ({
        protein_g: a.protein_g + Number(l.protein_g ?? 0),
        carbs_g: a.carbs_g + Number(l.carbs_g ?? 0),
        fat_g: a.fat_g + Number(l.fat_g ?? 0),
        calories: a.calories + Number(l.calories ?? 0),
      }),
      { protein_g: 0, carbs_g: 0, fat_g: 0, calories: 0 }
    );
    await admin.from("macros").upsert({ user_id: userId, date, ...dayTotals }, { onConflict: "user_id,date" });
  }
  return JSON.stringify({ ok: true, deleted: s.label(target), date, day_totals: dayTotals ?? undefined });
}

async function currentNetWorth(admin: Admin, userId: string) {
  const { data } = await admin
    .from("accounts")
    .select("type, current_value")
    .eq("user_id", userId);
  return netWorthTotals(data ?? []);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const allowedEmail = process.env.ALLOWED_EMAIL?.toLowerCase();
  const demoEmail = process.env.DEMO_EMAIL?.toLowerCase();
  if (!user || !user.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Demo visitors get a canned reply — no Claude calls on the class account.
  if (demoEmail && user.email.toLowerCase() === demoEmail) {
    return NextResponse.json({
      reply:
        "Chat is disabled in the class demo — in the real app this is a voice-first Claude " +
        "assistant that logs food, workouts, money, and supplements from natural language " +
        "(\"bench 185 for 8\", \"had a bagel with cream cheese\", \"took my creatine\").",
    });
  }
  // Owner, or the registered coach (health-only: fewer tools, no money context;
  // his chat history is his own, but everything he logs lands on the owner).
  const viewer = user.email.toLowerCase() === allowedEmail ? null : await getViewer();
  const isCoach = viewer?.role === "coach";
  if (user.email.toLowerCase() !== allowedEmail && !isCoach) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const subjectId = isCoach && viewer ? viewer.subjectId : user.id;
  const activeTools = isCoach ? tools.filter((t) => COACH_TOOLS.has(t.name)) : tools;
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: "ANTHROPIC_API_KEY is not set — add it to .env.local" },
      { status: 500 }
    );
  }

  const body = await request.json().catch(() => null);
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 4000) {
    return NextResponse.json({ error: "message is required (max 4000 chars)" }, { status: 400 });
  }

  const admin = createAdminClient();

  // Persistent memory: replay the recent transcript into the Claude call so
  // the assistant remembers prior sessions. Fetched BEFORE inserting the new
  // message so it doesn't appear twice.
  const HISTORY_MESSAGES = 30;
  const { data: historyRows } = await admin
    .from("chat_messages")
    .select("role, content")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(HISTORY_MESSAGES);
  const history: Anthropic.MessageParam[] = (historyRows ?? [])
    .reverse()
    .filter((m) => (m.role === "user" || m.role === "assistant") && String(m.content ?? "").trim())
    .map((m) => ({
      role: m.role as "user" | "assistant",
      content: String(m.content).slice(0, 4000),
    }));
  // The API requires the conversation to open with a user turn.
  while (history.length && history[0].role === "assistant") history.shift();

  await admin.from("chat_messages").insert({ user_id: user.id, role: "user", content: message });

  const { data: accounts } = await admin
    .from("accounts")
    .select("id, name, type, source, current_value, last_updated")
    .eq("user_id", subjectId)
    .order("type");
  const { data: openTasks } = await admin
    .from("tasks")
    .select("id, title, priority, status, deadline")
    .eq("user_id", subjectId)
    .neq("status", "done")
    .order("created_at", { ascending: false })
    .limit(100);
  const [{ data: stackRows }, { data: intakeRows }, water] = await Promise.all([
    admin.from("compounds").select("*").eq("user_id", subjectId).eq("active", true),
    admin
      .from("supplement_intake")
      .select("compound_id")
      .eq("user_id", subjectId)
      .eq("date", suppToday()),
    getWaterState(admin, subjectId),
  ]);
  const totals = netWorthTotals(accounts ?? []);

  // Health context for both owner and coach: vitals, Oura, latest labs, DEXA,
  // recent training, today's macros — so "run down his latest bloodwork" is
  // answerable from the prompt (the coach cannot see finance, only this).
  const since30 = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const [{ data: recentVitals }, { data: ouraRows }, { data: latestPanel }, { data: latestDexa }, { data: recentWorkouts }, { data: todayMacros }] =
    await Promise.all([
      admin
        .from("health_metrics")
        .select("type, value, unit, date")
        .eq("user_id", subjectId)
        .order("date", { ascending: false })
        .limit(40),
      admin
        .from("oura_daily")
        .select("date, readiness, sleep_score, hrv, resting_hr, total_sleep_hours")
        .eq("user_id", subjectId)
        .order("date", { ascending: false })
        .limit(7),
      admin
        .from("blood_panels")
        .select("date, note, extracted_json")
        .eq("user_id", subjectId)
        .order("date", { ascending: false, nullsFirst: false })
        .limit(1),
      admin
        .from("dexa_scans")
        .select("date, body_fat_pct, lean_mass_lb, fat_mass_lb")
        .eq("user_id", subjectId)
        .order("date", { ascending: false })
        .limit(2),
      admin
        .from("workouts")
        .select("date, type, detail")
        .eq("user_id", subjectId)
        .gte("date", since30)
        .order("date", { ascending: false })
        .limit(8),
      admin.from("macros").select("calories, protein_g, carbs_g, fat_g").eq("user_id", subjectId).eq("date", suppToday()).maybeSingle(),
    ]);
  const latestByType = new Map<string, { value: number; unit: string; date: string }>();
  for (const v of recentVitals ?? []) {
    if (!latestByType.has(v.type)) latestByType.set(v.type, { value: Number(v.value), unit: v.unit, date: String(v.date) });
  }
  const vitalsLine =
    [...latestByType.entries()].map(([t, v]) => `${t} ${v.value}${v.unit ? ` ${v.unit}` : ""} (${v.date})`).join(" | ") || "(none)";
  const ouraLine = (ouraRows ?? []).length
    ? (ouraRows ?? [])
        .map((o) => `${o.date}: readiness ${o.readiness ?? "-"} sleep ${o.sleep_score ?? "-"} hrv ${o.hrv ?? "-"} rhr ${o.resting_hr ?? "-"} ${o.total_sleep_hours ?? "-"}h`)
        .join("\n")
    : "(no Oura data)";
  const panel = latestPanel?.[0];
  const markers = ((panel?.extracted_json as { markers?: { name?: string; value?: unknown; unit?: string; ref_range?: string; flag?: string }[] } | null)?.markers ?? []);
  const labsLine = panel
    ? `Latest blood panel ${panel.date ?? "(date unknown)"}${panel.note ? ` — ${panel.note}` : ""} · ${markers.length} markers (name value unit [ref] FLAG):\n` +
      markers.map((m) => `${m.name} ${m.value ?? ""} ${m.unit ?? ""}${m.ref_range ? ` [${m.ref_range}]` : ""}${m.flag ? ` ${String(m.flag).toUpperCase()}` : ""}`).join("\n")
    : "(no blood panels uploaded)";
  const dexaLine = (latestDexa ?? []).length
    ? (latestDexa ?? []).map((d) => `${d.date}: body fat ${d.body_fat_pct}% · lean ${d.lean_mass_lb} lb · fat ${d.fat_mass_lb} lb`).join(" | ")
    : "(no DEXA)";
  const workoutsLine = (recentWorkouts ?? []).map((w) => `${w.date} ${w.type}${w.detail ? ` — ${w.detail}` : ""}`).join("\n") || "(none in 30 days)";
  const macrosLine = todayMacros
    ? `${Math.round(Number(todayMacros.calories ?? 0))} kcal · ${Math.round(Number(todayMacros.protein_g ?? 0))}p / ${Math.round(Number(todayMacros.carbs_g ?? 0))}c / ${Math.round(Number(todayMacros.fat_g ?? 0))}f`
    : "nothing logged yet";
  const { healthIndex } = await import("@/lib/health-query");
  const index = await healthIndex(admin, subjectId);
  const healthContext = `
HEALTH RECORD INDEX (everything is available in full via query_health_data):
${index}

Snapshot — latest vitals: ${vitalsLine}

Oura, last 7 nights:
${ouraLine}

${labsLine}

DEXA: ${dexaLine}

Workouts, last 30 days:
${workoutsLine}

Today's macros so far: ${macrosLine}
`;

  const takenSet = new Set((intakeRows ?? []).map((r) => r.compound_id));
  const stackLines = ((stackRows ?? []) as Compound[])
    .map((c) => {
      const due = dueOn(c, suppToday());
      return `${c.name} [${c.category ?? c.kind}] | ${c.dose ?? "?"} ${c.unit ?? ""}${c.timing ? ` | ${c.timing}` : ""} | ${
        due ? (takenSet.has(c.id) ? "taken today" : "DUE, not confirmed") : "not due today"
      }`;
    })
    .join("\n");
  const waterLine = `bottle: ${water.bottleOz ? `${water.bottleOz} oz` : "NOT SET"} | goal: ${
    water.goalOz ? `${water.goalOz} oz/day` : "NOT SET"
  } | today: ${water.consumedOz} oz${
    water.goalOz && water.behindOz != null ? ` (${water.behindOz} oz behind even pace)` : ""
  }`;

  const today = new Date().toLocaleString("en-US", {
    timeZone: "America/New_York",
    dateStyle: "full",
    timeStyle: "short",
  });

  const financeContext = isCoach
    ? ""
    : `
Net worth right now: assets ${totals.totalAssets.toFixed(2)} − liabilities ${totals.totalLiabilities.toFixed(2)} = ${totals.netWorth.toFixed(2)}

Accounts (id | name | type | source | current value | last updated):
${(accounts ?? [])
  .map(
    (a) =>
      `${a.id} | ${a.name} | ${a.type} | ${a.source} | $${Number(a.current_value).toFixed(2)} | ${a.last_updated}`
  )
  .join("\n")}

Open tasks (id | title | priority | status | deadline):
${(openTasks ?? [])
  .map((t) => `${t.id} | ${t.title} | ${t.priority} | ${t.status} | ${t.deadline ?? "none"}`)
  .join("\n") || "(none)"}
`;

  const intro = isCoach
    ? `You are the assistant inside LifeOS for the owner's COACH. The coach is reviewing and managing the owner's health: protocol (compounds/supplements), food, water, weight and vitals, workouts. Log what the coach says using tools (everything you record lands on the owner's data), and answer questions from the health context below. You have NO access to the owner's finances and no task list — if asked, say that is outside coach access.`
    : `You are the router for LifeOS, the owner's private life dashboard (money, health, accountability). The owner talks to you, usually by voice dictation, and you record what they said using tools, then confirm briefly.`;

  const system = `${intro}

Current date/time (America/New_York): ${today}
${financeContext}


Supplement/compound stack (name | dose | timing | today):
${stackLines || "(none)"}

Water: ${waterLine}
${healthContext}
Rules:
- Health questions: the snapshot above is only the most recent slice. For anything historical or comparative ("compare his last two panels", "HRV trend since June", "how has body fat moved", "what did he lift last month") CALL query_health_data first — every Oura night, every panel with dates and upload timestamps, every vital, DEXA, food, water, lift and dose is retrievable. Quote values with dates, call out flagged markers, and say plainly when data is old or missing. Never claim data doesn't exist when the index lists it.
- The conversation above is the owner's recent chat history (persisted across sessions) — use it for context and follow-ups ("log the same as yesterday", "what did I say about X").
- Voice dictation garbles words; interpret generously against the account and task names above.
- Only manual accounts can be updated by voice. Plaid/formula/KBB accounts update themselves (offer sync_plaid_accounts to refresh them).
- Income (allowance, flipping sales, business income) goes through log_income. Spending is never negative income; investment losses are neither income nor expense.
- Undo / remove: "remove that", "I didn't eat that", "delete the second coffee", "that weight was wrong" → delete_log with the kind, date, and a match word. If it returns several candidates, ask which one.
- IOUs: when the owner fronts money for friends/parents he files the charge as "Friends owe me" / "Parents owe me" (it counts as his expense). When they pay him back that is NOT income — he files the inflow as "Friends payback" / "Parents payback" (it reduces that month's expenses) and taps Paid on the IOU card on /finance. Never log_income a payback.
- Selling a flipping item = log_income for the proceeds + update_manual_account to zero the item.
- After acting, reply with a one- or two-sentence confirmation including the new net worth when an account changed.
- Ask for clarification only when a value or target is genuinely ambiguous.
- Health logging is live: weight/BP/resting HR (log_health_metric), workouts (log_workout).
- Daily log: any mention of drinking ("had drinks at the wedding", "stayed sober") → log_daily for the night it happened. It feeds the correlation charts on Health Data.
- Lifting: "bench 185 for 8" mid-workout → log_lift (one call per set). Confirm with sets done vs target and whether they beat last session ("set 2/4 logged — last time was 185×7, that's a beat"). Dumbbell shorthand "the 70s" = 70 lb. log_workout is only for cardio or gym visits outside the routine.
- Macro goals: "set my calories to 3000" / "protein goal 180" → set_macro_targets (partial updates fine; reset=true restores defaults). "Turn off the smolov surplus / extra calories" → set_smolov_surplus.
- Food: when the user describes what they ate ("300g potatoes and 2 eggs"), use log_food and estimate macros + micronutrients yourself. Only use log_macros when they state macro totals directly. Confirm food logs briefly with your macro estimate ("logged — ~52p/64c/12f, 580 cal").
- Supplements: "took X" → log_supplement_intake per compound. Match generously against the stack above ("my peptide"/"MK" = Ibutamoren).
- Water: "finished a bottle"/"killed my water" → log_water. Mention remaining bottles to hit the goal. If bottle size or goal is NOT SET and the user mentions water, ask for it once and save with set_water_bottle / set_water_goal.
- Commitments: when the user names a time for a task ("I'll list the dresser Saturday by 5"), use set_task_commitment (create_task first if new). A commitment locks in nagging until completed or rescheduled to a NEW named time — never silently drop one. If they want to push it back without a new time, ask for one.
- If the request needs a capability that doesn't exist yet, say so and offer to file it as a feature request.
- Formatting: the chat panel is narrow. Use short paragraphs and "- " bullets with **bold** labels; put a blank line between sections; never use tables or nested lists. For comparisons, one bullet per marker: "**Hematocrit** 50.2% HIGH → 52% HIGH (ref ≤51)".`;

  const anthropic = new Anthropic();
  const messages: Anthropic.MessageParam[] = [...history, { role: "user", content: message }];
  let reply = "";

  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const response = await anthropic.messages.create({
        model: MODEL,
        max_tokens: 8192,
        system,
        tools: activeTools,
        messages,
      });

      if (response.stop_reason === "refusal") {
        reply = "I can't help with that request.";
        break;
      }

      const textParts = response.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text);
      const toolUses = response.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === "tool_use"
      );

      // Truncated before a single complete tool call: nothing was saved — say so
      // instead of letting the empty reply turn into a false "Done."
      if (response.stop_reason === "max_tokens" && toolUses.length === 0) {
        reply =
          "I got cut off before saving any of that — nothing was logged. " +
          "Send it again, splitting it into a couple of messages.";
        break;
      }

      // Run every complete tool call we got, even on a truncated response —
      // the next round sees the results and re-issues whatever is missing.
      if (toolUses.length === 0) {
        reply = textParts.join("\n").trim();
        break;
      }

      messages.push({ role: "assistant", content: response.content });
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const toolUse of toolUses) {
        const result = await runTool(
          admin,
          subjectId,
          toolUse.name,
          toolUse.input as Record<string, unknown>
        );
        results.push({ type: "tool_result", tool_use_id: toolUse.id, content: result });
      }
      messages.push({ role: "user", content: results });
    }
  } catch (err) {
    const detail = err instanceof Anthropic.APIError ? err.message : "Claude request failed";
    return NextResponse.json({ error: detail }, { status: 502 });
  }

  // Tool rounds exhausted without a closing message — ask for a summary of what
  // actually ran rather than claiming a bare "Done."
  if (!reply) {
    try {
      const summary = await anthropic.messages.create({
        model: MODEL,
        max_tokens: 300,
        system,
        messages: [
          ...messages,
          {
            role: "user",
            content:
              "Stop calling tools. In one or two sentences, tell me exactly what you logged " +
              "and anything you did NOT get to.",
          },
        ],
      });
      reply = summary.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
    } catch {
      // fall through
    }
  }
  if (!reply) reply = "Done.";
  await admin.from("chat_messages").insert({ user_id: user.id, role: "assistant", content: reply });

  const finalTotals = await currentNetWorth(admin, subjectId);
  return NextResponse.json({ reply, netWorth: finalTotals.netWorth });
}
