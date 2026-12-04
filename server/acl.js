export function canCreate(user) {
  return ["admin", "editor", "owner"].includes(user?.role);
}

function hasAccess(user, doc, levels) {
  if (!user || !doc) return false;
  if (user.role === "admin" || user.role === "owner") return true;
  // Documents inherit membership permissions until an explicit ACL is assigned.
  return doc.acl == null || levels.includes(doc.acl[user.id]);
}

export function canRead(user, doc) {
  return hasAccess(user, doc, ["reader", "editor", "restorer"]);
}
export function canEdit(user, doc) {
  return canCreate(user) && hasAccess(user, doc, ["editor"]);
}
export function canRestore(user, doc) {
  return canCreate(user) && hasAccess(user, doc, ["restorer"]);
}
