import { forwardRef, type SVGProps } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  Alert02Icon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  ArrowRight02Icon,
  ArrowTurnBackwardIcon,
  AiBrain01Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  CompassIcon,
  FlashIcon,
  LayoutGridIcon,
  Message02Icon,
  MessageAdd01Icon,
  PauseIcon,
  PencilEdit02Icon,
  PlayIcon,
  Delete02Icon,
  PinIcon,
  Plug01Icon,
  PlusSignIcon,
  RefreshIcon,
  Robot01Icon,
  Search01Icon,
  Settings01Icon,
  SparklesIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "../lib/utils";

export type { IconSvgElement };

export type IconProps = Omit<
  SVGProps<SVGSVGElement>,
  "ref" | "stroke" | "strokeWidth"
> & {
  size?: number | string;
  stroke?: number | string;
};

export type Icon = ReturnType<typeof defineIcon>;

export function defineIcon(
  name: string,
  glyph: IconSvgElement,
  { filled = false }: { filled?: boolean } = {},
) {
  const Component = forwardRef<SVGSVGElement, IconProps>(
    ({ className, stroke, ...props }, ref) => (
      <HugeiconsIcon
        ref={ref}
        icon={glyph}
        className={cn("icon", `icon-${name}`, className)}
        {...(filled ? { fill: "currentColor" } : {})}
        {...(stroke === undefined ? {} : { strokeWidth: Number(stroke) })}
        {...props}
      />
    ),
  );
  Component.displayName = `Icon(${name})`;
  return Component;
}

export const IconAlertTriangle = defineIcon("alert-triangle", Alert02Icon);
export const IconArrowRight = defineIcon("arrow-right", ArrowRight02Icon);
export const IconArrowTurnBackward = defineIcon("arrow-turn-backward", ArrowTurnBackwardIcon);
export const IconBolt = defineIcon("bolt", FlashIcon);
export const IconBrain = defineIcon("brain", AiBrain01Icon);
export const IconCheck = defineIcon("check", Tick02Icon);
export const IconCheckCircle = defineIcon("check-circle", CheckmarkCircle02Icon);
export const IconChevronDown = defineIcon("chevron-down", ArrowDown01Icon);
export const IconChevronRight = defineIcon("chevron-right", ArrowRight01Icon);
export const IconClock = defineIcon("clock", Clock01Icon);
export const IconCompass = defineIcon("compass", CompassIcon);
export const IconLayoutCollage = defineIcon("layout-collage", LayoutGridIcon);
export const IconMessagePlus = defineIcon("message-plus", MessageAdd01Icon);
export const IconMessages = defineIcon("messages", Message02Icon);
export const IconPause = defineIcon("pause", PauseIcon);
export const IconPencil = defineIcon("pencil", PencilEdit02Icon);
export const IconPlay = defineIcon("play", PlayIcon);
export const IconTrash = defineIcon("trash", Delete02Icon);
export const IconPinFilled = defineIcon("pin-filled", PinIcon, { filled: true });
export const IconPlug = defineIcon("plug", Plug01Icon);
export const IconPlus = defineIcon("plus", PlusSignIcon);
export const IconRefresh = defineIcon("refresh", RefreshIcon);
export const IconRobot = defineIcon("robot", Robot01Icon);
export const IconSearch = defineIcon("search", Search01Icon);
export const IconSettings = defineIcon("settings", Settings01Icon);
export const IconSparkles = defineIcon("sparkles", SparklesIcon);
export const IconX = defineIcon("x", Cancel01Icon);
