import type { ComponentType } from "react";
import {
  IconBolt,
  IconBrain,
  IconClock,
  IconCompass,
  IconLayoutCollage,
  IconMessages,
  IconPlug,
  IconSparkles,
  type IconProps,
} from "../components/icons";

export type SectionId =
  | "chats"
  | "chief-of-staff"
  | "bots"
  | "routines"
  | "memory"
  | "skills"
  | "artifacts"
  | "apps";

export type SectionDef = {
  id: SectionId;
  label: string;
  icon: ComponentType<IconProps>;
  subPath: string;
};

export const SECTIONS: SectionDef[] = [
  { id: "chats", label: "Chats", icon: IconMessages, subPath: "chats" },
  { id: "chief-of-staff", label: "Chief of Staff", icon: IconCompass, subPath: "chief-of-staff" },
  { id: "bots", label: "Bots", icon: IconBolt, subPath: "bots" },
  { id: "routines", label: "Routines", icon: IconClock, subPath: "routines" },
  { id: "memory", label: "Memory", icon: IconBrain, subPath: "memory" },
  { id: "skills", label: "Skills", icon: IconSparkles, subPath: "skills" },
  { id: "artifacts", label: "Artifacts", icon: IconLayoutCollage, subPath: "artifacts" },
  { id: "apps", label: "Apps", icon: IconPlug, subPath: "apps" },
];

export function sectionForSubPath(subPath: string): SectionId {
  const clean = subPath.replace(/^\/+/, "").split(/[/?]/)[0]?.toLowerCase() ?? "";
  const found = SECTIONS.find((section) => clean === section.subPath || clean.startsWith(`${section.subPath}/`));
  return found?.id ?? "chats";
}

export function sectionPanelFor(id: SectionId): "bots" | "conversations" {
  return id === "bots" ? "bots" : "conversations";
}
