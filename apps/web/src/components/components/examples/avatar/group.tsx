import { Avatar, AvatarFallback, AvatarGroup, AvatarImage } from "@nyte-ai/ui/avatar";

const members = [
  {
    id: "il",
    initials: "IL",
    name: "interfaces-lab",
    src: "https://github.com/interfaces-lab.png",
    tone: "neutral",
  },
  { id: "mk", initials: "MK", name: "Maya Kim", tone: "blue" },
  { id: "tr", initials: "TR", name: "Tomasz R.", tone: "orange" },
  { id: "sl", initials: "SL", name: "Sora Lin", tone: "violet" },
  { id: "al", initials: "AL", name: "Alex Lee", tone: "green" },
] as const;

export function Component() {
  return (
    <AvatarGroup max={3} size="lg">
      {members.map((member) => (
        <Avatar key={member.id} tone={member.tone}>
          {"src" in member && <AvatarImage src={member.src} alt={member.name} />}
          <AvatarFallback>{member.initials}</AvatarFallback>
        </Avatar>
      ))}
    </AvatarGroup>
  );
}
