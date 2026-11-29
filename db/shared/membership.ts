// Engine-neutral membership values shared by the PostgreSQL and MariaDB schema trees.
export const membershipRoles = [
  "owner",
  "administrator",
  "editor",
  "member",
] as const;
export const membershipStatuses = [
  "pending",
  "approved",
  "suspended",
  "rejected",
  "former",
] as const;
export type MembershipRole = (typeof membershipRoles)[number];
export type MembershipStatus = (typeof membershipStatuses)[number];
