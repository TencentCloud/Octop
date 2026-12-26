import {
  type LucideIcon,
  Boxes,
  Building2,
  Folder,
  Lightbulb,
  MapPin,
  Tag as TopicTag,
  UserRound,
  Wrench,
  CalendarDays,
  ListChecks,
  Signpost,
  FileText,
} from "lucide-react";

const topicIcons: Record<string, LucideIcon> = {
  project: Folder,
  concept: Lightbulb,
  tool: Wrench,
  person: UserRound,
  user: UserRound,
  task: ListChecks,
  decision: Signpost,
  fact: FileText,
  place: MapPin,
  organization: Building2,
  event: CalendarDays,
  object: Boxes,
};

export function memoryTopicIcon(type: string) {
  return topicIcons[type.toLowerCase()] ?? TopicTag;
}
