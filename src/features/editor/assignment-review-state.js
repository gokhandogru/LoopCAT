/** Owner review is tied to the exact current target, never to imported labels. */
export function recordAssignmentOwnerReview(segment, project, now = () => new Date().toISOString()) {
  if (!segment.assignmentProvenance || project?.assignmentContext?.role === "translator") return;
  const provenance = { ...segment.assignmentProvenance };
  if (segment.reviewState === "reviewed") {
    provenance.ownerReviewedAt = now();
    provenance.ownerReviewedTarget = segment.target;
  } else {
    delete provenance.ownerReviewedAt;
    delete provenance.ownerReviewedTarget;
  }
  segment.assignmentProvenance = provenance;
}
