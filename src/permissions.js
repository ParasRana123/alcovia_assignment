const { AppError } = require('./errors');

const VALID_ROLES = ['teen', 'parent', 'coach'];

// Verify that caller_id and role are valid and belong to a real record
function authenticateCaller(callerId, role, store) {
  if (typeof callerId !== 'string' || !callerId.trim()) {
    throw new AppError('invalid_request', 'caller_id is required');
  }

  if (!VALID_ROLES.includes(role)) {
    throw new AppError('invalid_request', 'role must be one of: teen, parent, coach');
  }

  const cleanCallerId = callerId.trim();
  let record = null;

  if (role === 'teen') {
    record = store.students.find((s) => s.student_id === cleanCallerId);
  } else if (role === 'parent') {
    record = store.parents.find((p) => p.parent_id === cleanCallerId);
  } else if (role === 'coach') {
    record = store.coaches.find((c) => c.coach_id === cleanCallerId);
  }

  if (!record) {
    throw new AppError('forbidden', 'Caller is not recognized for this role');
  }

  return {
    callerId: cleanCallerId,
    role,
    record,
  };
}

// Return the list of student_ids this caller is allowed to view or act on
function getAllowedStudentIds(caller) {
  if (caller.role === 'teen') {
    return [caller.callerId];
  }

  if (caller.role === 'parent' || caller.role === 'coach') {
    return [...caller.record.student_ids];
  }

  return [];
}

// Ensure the target student exists and the caller is authorized to access them
function requireStudentAccess(caller, studentId, store) {
  if (typeof studentId !== 'string' || !studentId.trim()) {
    throw new AppError('invalid_request', 'student_id is required');
  }

  const cleanStudentId = studentId.trim().toUpperCase();
  const student = store.students.find((s) => s.student_id === cleanStudentId);

  if (!student) {
    throw new AppError('not_found', `Student ${cleanStudentId} was not found`);
  }

  const allowedIds = getAllowedStudentIds(caller);
  if (!allowedIds.includes(cleanStudentId)) {
    throw new AppError('forbidden', `You do not have access to student ${cleanStudentId}`);
  }

  return student;
}

// Only coaches can see internal-audience FAQs and internal session notes
function canViewInternalContent(caller) {
  return caller.role === 'coach';
}

module.exports = {
  VALID_ROLES,
  authenticateCaller,
  getAllowedStudentIds,
  requireStudentAccess,
  canViewInternalContent,
};
