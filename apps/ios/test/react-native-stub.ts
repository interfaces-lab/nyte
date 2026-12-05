/** The few `react-native` values pure modules read at import, so tests run without the native runtime. */
export const Platform = { OS: "ios", isPad: false } as const;
