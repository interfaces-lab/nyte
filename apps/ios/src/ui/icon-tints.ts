export interface IconColors {
  readonly ink: string;
  readonly fill: readonly [string, string];
}

const dark = {
  blue: { ink: "#91C1FF", fill: ["#303E54", "#273248"] },
  gray: { ink: "#E3E6EC", fill: ["#42454C", "#363940"] },
  purple: { ink: "#CEB7FF", fill: ["#44395D", "#342C49"] },
  teal: { ink: "#91E0D2", fill: ["#294846", "#233D3B"] },
  indigo: { ink: "#B7C1FF", fill: ["#383E60", "#2C314F"] },
  black: { ink: "#FAFAFB", fill: ["#49494D", "#37373C"] },
  orange: { ink: "#FFC69D", fill: ["#523E35", "#44322B"] },
} as const satisfies Record<string, IconColors>;

const light = {
  blue: { ink: "#265997", fill: ["#E9F2FF", "#DCEAFF"] },
  gray: { ink: "#484D58", fill: ["#EFF0F4", "#E3E6EB"] },
  purple: { ink: "#69449B", fill: ["#F3ECFF", "#EAE0FC"] },
  teal: { ink: "#19675D", fill: ["#E3F6F1", "#D5EDE8"] },
  indigo: { ink: "#454F9A", fill: ["#EDEFFF", "#E1E5FF"] },
  black: { ink: "#2D2D32", fill: ["#EDEDEF", "#DFDFE3"] },
  orange: { ink: "#8F4923", fill: ["#FFF0E5", "#FCE4D4"] },
} as const satisfies Record<keyof typeof dark, IconColors>;

export const iconTints = { light, dark };
export type IconTint = keyof typeof dark;
