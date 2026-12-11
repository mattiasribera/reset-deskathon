/** Which agents a floor shows. With a department open, the floor is that
 *  department's office: its members plus the CEO, who walks every floor.
 *  With no department open, the floor shows the whole company. */
export function visibleOnFloor(
  agent: { id: string; isGod?: boolean },
  departmentId: string | null,
  membership: Record<string, string | undefined>
): boolean {
  if (!departmentId || agent.isGod) return true;
  return membership[agent.id] === departmentId;
}
