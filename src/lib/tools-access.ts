const ownerEmail = "christiancutter02@gmail.com";

function isVerifiedOwner(email: string | null | undefined, verified: boolean) {
  return verified && email?.trim().toLowerCase() === ownerEmail;
}

// Keep Email tied to one verified identity even if general admin access expands.
export const isToolsAdmin = isVerifiedOwner;
export const isEmailOwner = isVerifiedOwner;

// An Auth outage should block access without telling a running editor to
// dispose of unsaved work as if the session had been revoked.
export function isTemporaryAuthError(error: { name: string; status?: number } | null) {
  return error?.name === "AuthRetryableFetchError" || error?.status === 429 ||
    (error?.status ?? 0) >= 500;
}

export function isToolsPage(pathname: string) {
  return pathname === "/tools" || pathname.startsWith("/tools/");
}

export function isCoach(email: string | null | undefined, verified: boolean) {
  const normalized = email?.trim().toLowerCase() ?? "";
  return (
    verified &&
    (normalized === ownerEmail || /^[^@\s]+@velocity-swimming\.com$/.test(normalized))
  );
}

export function isToolsApi(pathname: string) {
  return [
    "/api/data",
    "/api/attendance",
    "/api/workshare",
    "/api/times",
    "/api/masters",
    "/api/coach",
    "/api/email",
  ].some((prefix) => within(pathname, prefix));
}

export interface ToolsIdentity {
  email?: string | null;
  emailVerified: boolean;
  staff: boolean;
  workshareStaff?: boolean;
}

export interface ToolsCapabilities {
  signedIn?: boolean;
  allTools: boolean;
  staff: boolean;
  coach?: boolean;
  emailOwner?: boolean;
}

export function getToolsCapabilities(
  user: ToolsIdentity | null | undefined,
): ToolsCapabilities {
  return {
    signedIn: Boolean(user?.email?.trim()) && user?.emailVerified === true,
    allTools: isToolsAdmin(user?.email, user?.emailVerified === true),
    coach: isCoach(user?.email, user?.emailVerified === true),
    emailOwner: isEmailOwner(user?.email, user?.emailVerified === true),
    staff:
      user?.emailVerified === true &&
      (user.staff === true || user.workshareStaff === true),
  };
}

function within(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

export function isCoachPath(pathname: string) {
  return within(pathname, "/tools/coach") || within(pathname, "/api/coach");
}

export function isEmailPath(pathname: string) {
  return within(pathname, "/tools/email") || within(pathname, "/api/email");
}

/** Admin endpoints use database-confirmed staff authority. */
export function isStaffToolsPath(pathname: string) {
  return (
    within(pathname, "/tools/admin") ||
    [
      "/api/workshare/accounts",
      "/api/workshare/athletes",
      "/api/workshare/seasons",
      "/api/workshare/tickets",
    ].some((prefix) => within(pathname, prefix))
  );
}

/** Released read-only tools, plus Account. Unknown routes stay restricted. */
export function isSignedInToolsPath(pathname: string) {
  return (
    ["/tools", "/tools/", "/api/times", "/api/masters"].includes(pathname) ||
    [
      "/tools/team",
      "/api/times/team",
      "/api/times/comparisons",
      "/tools/my-times",
      "/tools/times",
      "/tools/rankings",
      "/tools/college",
      "/tools/records",
      "/tools/masters",
      "/tools/standards",
    ].some((prefix) => within(pathname, prefix))
  );
}

export function canAccessToolsPath(
  pathname: string,
  user: ToolsIdentity | null | undefined,
) {
  if (!isToolsPage(pathname) && !isToolsApi(pathname)) return false;
  const access = getToolsCapabilities(user);
  if (isEmailPath(pathname)) return access.emailOwner === true;
  if (isCoachPath(pathname)) return access.coach === true;
  return (
    access.allTools ||
    (access.signedIn && isSignedInToolsPath(pathname)) ||
    (access.staff && isStaffToolsPath(pathname))
  );
}

export function getToolsHome(user: ToolsIdentity | null | undefined) {
  return getToolsCapabilities(user).signedIn ? "/tools" : "/login";
}

/** `next` has already been validated as a safe, same-site path by the callback. */
export function getToolsSignInDestination(
  user: ToolsIdentity | null | undefined,
  next = "/tools",
  linking = false,
) {
  const pathname = next.split(/[?#]/, 1)[0];
  if (!isToolsPage(pathname)) return next;
  const home = getToolsHome(user);
  if (home === "/login") return home;
  if (linking && pathname === "/tools") return next;
  return canAccessToolsPath(pathname, user) ? next : home;
}
