// Task helpers shared by views.

export const isAssignedTo = (task, userId) =>
  Boolean(userId) && (task.assigneeId === userId || task.assignee2Id === userId);
