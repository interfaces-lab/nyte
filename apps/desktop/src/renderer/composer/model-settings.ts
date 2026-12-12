  modelSettings: definePreference(
    { key: "nyte:model-settings:v1" },
    Type.Record(
      Type.String(),
      Type.Object({
        thinking: Type.Enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"]),
        fast: Type.Boolean(),
        daybreak: Type.Optional(Type.Boolean()),
      }),
    ),
    {},
  ),
