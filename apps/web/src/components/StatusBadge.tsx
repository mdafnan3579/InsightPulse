// WHY: a small coloured label for study/interview status, so the status is
// visible at a glance in lists.
import type { InterviewStatus, StudyStatus } from "@insightpulse/shared";

const LABELS: Record<StudyStatus | InterviewStatus, string> = {
  draft: "Draft",
  active: "Active",
  closed: "Closed",
  in_progress: "In progress",
  completed: "Completed",
};

// WHY: one component for every status pill in the app.
export function StatusBadge({ status }: { status: StudyStatus | InterviewStatus }) {
  return <span className={`badge badge-${status}`}>{LABELS[status]}</span>;
}
