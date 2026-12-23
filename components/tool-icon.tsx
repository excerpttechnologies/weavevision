import {
  Camera,
  Image as ImageIcon,
  Layers,
  Move,
  PersonStanding,
  Repeat,
  Scissors,
  Shirt,
  Sparkles,
  UserRound,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";

const MAP: Record<string, LucideIcon> = {
  "user-round": UserRound,
  "person-standing": PersonStanding,
  sparkles: Sparkles,
  image: ImageIcon,
  move: Move,
  repeat: Repeat,
  shirt: Shirt,
  scissors: Scissors,
  camera: Camera,
  "wand-sparkles": WandSparkles,
  layers: Layers,
};

export function ToolIcon({ name, className }: { name: string; className?: string }) {
  const Icon = MAP[name] ?? Sparkles;
  return <Icon className={className} />;
}
