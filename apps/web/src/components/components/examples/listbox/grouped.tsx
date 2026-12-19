import {
  Listbox,
  ListboxGroup,
  ListboxGroupLabel,
  ListboxItem,
  ListboxLabel,
  ListboxList,
} from "@nyte-ai/ui/listbox";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

const teams = [
  {
    name: "Engineering",
    members: [
      { id: "user-1", name: "Alex Morgan" },
      { id: "user-2", name: "Sam Taylor" },
      { id: "user-3", name: "Jamie Wilson", away: true },
    ],
  },
  {
    name: "Design",
    members: [
      { id: "user-4", name: "Robin Chen" },
      { id: "user-5", name: "Casey Brown" },
    ],
  },
] as const satisfies readonly {
  readonly name: string;
  readonly members: readonly { readonly id: string; readonly name: string; readonly away?: true }[];
}[];

export function Component() {
  return (
    <Listbox defaultValue="user-2">
      <div {...props(styles.field)}>
        <ListboxLabel>Assign to</ListboxLabel>
        <ListboxList>
          {teams.map((team) => (
            <ListboxGroup key={team.name}>
              <ListboxGroupLabel>{team.name}</ListboxGroupLabel>
              {team.members.map((member) => (
                <ListboxItem
                  key={member.id}
                  value={member.id}
                  disabled={"away" in member}
                  description={"away" in member ? "Away until Monday" : undefined}
                >
                  {member.name}
                </ListboxItem>
              ))}
            </ListboxGroup>
          ))}
        </ListboxList>
      </div>
    </Listbox>
  );
}

const styles = create({
  field: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1_5,
    width: 280,
    maxWidth: "100%",
  },
});
