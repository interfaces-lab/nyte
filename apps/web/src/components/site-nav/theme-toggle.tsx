import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { Icon } from "@nyte-ai/ui/icon";
import { switchTheme, useTheme } from "~/lib/theme";

const THEMES = [
  { value: "light", label: "Light", icon: "sun" },
  { value: "dark", label: "Dark", icon: "moon" },
  { value: "system", label: "System", icon: "imac" },
] as const;

/** A menu that picks a light, dark or system theme. Its icon shows the theme in use. */
export function ThemeToggle() {
  const { theme: value, resolvedTheme } = useTheme();

  const choose = (next: unknown) => {
    const choice = THEMES.find((item) => item.value === next);
    if (choice) switchTheme(choice.value);
  };

  return (
    <Menu>
      <MenuTrigger
        aria-label="Theme"
        className="inline-flex size-(--site-nav-control) cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-fill-hover hover:text-foreground hero:text-white/72 hero:hover:bg-white/12 hero:hover:text-white"
      >
        <Icon name={resolvedTheme === "dark" ? "moon" : "sun"} />
      </MenuTrigger>
      <MenuContent align="end">
        <MenuRadioGroup value={value} onValueChange={choose}>
          {THEMES.map(({ value: item, label, icon }) => (
            <MenuRadioItem key={item} value={item} leading={<Icon name={icon} size="sm" />}>
              {label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
