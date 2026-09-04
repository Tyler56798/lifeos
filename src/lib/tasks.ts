// Open-task ordering shared by the dashboard and anything else that lists
// tasks: priority first, then the soonest deadline, then oldest-created.
// (Ordering by created_at DESC + limit hid old high-priority tasks behind
// freshly auto-created "Get refund" ones — 2026-09-04.)
const PRIORITY_RANK: Record<string, number> = { high: 0, med: 1, low: 2 };

export function sortOpenTasks<
  T extends { priority: string; deadline: string | null; created_at?: string | null },
>(tasks: T[]): T[] {
  return [...tasks].sort((a, b) => {
    const p = (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1);
    if (p !== 0) return p;
    if (a.deadline && b.deadline && a.deadline !== b.deadline) return a.deadline < b.deadline ? -1 : 1;
    if (a.deadline && !b.deadline) return -1;
    if (!a.deadline && b.deadline) return 1;
    return String(a.created_at ?? "") < String(b.created_at ?? "") ? -1 : 1;
  });
}
