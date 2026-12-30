import type { ToolsCapabilities } from "./tools-access";
import {
  BarChart3,
  ClipboardList,
  GraduationCap,
  Mail,
  Shield,
  ClipboardCheck,
  Timer,
  Users,
  type LucideIcon,
} from "lucide-react";

type Tool = {
  title: string;
  description: string;
  href: string;
  homeHref: string;
  icon: LucideIcon;
  adminOnly?: boolean;
};

export const timesViewPaths = {
  "my-times": "/tools/my-times",
  rankings: "/tools/rankings",
  // Retain these destinations for shared links from the former Times workspace.
  records: "/records",
  standards: "/standards",
} as const;

export const toolDirectory = {
  team: {
    title: "Team",
    description: "Group rank counts, athlete highlights, and meet breakdowns.",
    href: "/tools/team",
    homeHref: "/tools/team",
    icon: Users,
  },
  "my-times": {
    title: "Times",
    description:
      "Follow your primary and favorite athletes’ best times, motivational ranks, and all-time team rankings.",
    href: timesViewPaths["my-times"],
    homeHref: timesViewPaths["my-times"],
    icon: Timer,
  },
  rankings: {
    title: "Rankings",
    description:
      "Compare swimmers by event, age, and course, and explore performance rankings.",
    href: timesViewPaths.rankings,
    homeHref: timesViewPaths.rankings,
    icon: BarChart3,
  },
  college: {
    title: "College",
    description: "Velocity swimmers, their college teams and individual times.",
    href: "/tools/college",
    homeHref: "/tools/college",
    icon: GraduationCap,
  },
  admin: {
    title: "Admin",
    description:
      "Manage account contacts, athlete registration, and seasonal workshare requirements.",
    href: "/tools/admin",
    homeHref: "/tools/admin",
    icon: Shield,
    adminOnly: true,
  },
  coach: {
    title: "Coach",
    description:
      "Live meet qualification, bonus events, and supporting results.",
    href: "/tools/coach",
    homeHref: "/tools/coach",
    icon: ClipboardCheck,
    adminOnly: true,
  },
  data: {
    title: "Data",
    description: "Edit swimming data and add meet-result files.",
    href: "/tools/data",
    homeHref: "/tools/data",
    icon: ClipboardList,
    adminOnly: true,
  },
  email: {
    title: "Email",
    description:
      "Write personalized drafts in batches and copy each email for review.",
    href: "/tools/email",
    homeHref: "/tools/email",
    icon: Mail,
    adminOnly: true,
  },
} as const satisfies Record<string, Tool>;

export type ToolId = keyof typeof toolDirectory;

export function getAvailableTools(access: ToolsCapabilities) {
  const tools = Object.entries(toolDirectory) as [ToolId, Tool][];
  return tools.filter(([id, tool]) => {
    if (id === "email") return access.emailOwner === true;
    if (id === "coach") return access.coach === true;
    if (id === "admin") return access.staff;
    if (tool.adminOnly) return access.allTools;
    return access.signedIn || access.allTools;
  });
}

export const timesViews = [
  ["my-times", "Times", Timer],
  ["rankings", "Rankings", BarChart3],
] as const;

export type TimesView = keyof typeof timesViewPaths;

export function getTimesView(value: string | null): TimesView {
  return value && Object.hasOwn(timesViewPaths, value)
    ? (value as TimesView)
    : "rankings";
}
