import { fileURLToPath } from "node:url";
import { transformSync } from "@babel/core";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    {
      name: "ios-worklets",
      enforce: "post",
      transform(code, id) {
        if (!id.endsWith("-geometry.ts") || !code.includes("worklet")) return;
        return transformSync(code, {
          filename: id,
          configFile: false,
          babelrc: false,
          envName: "production",
          plugins: ["react-native-worklets/plugin"],
        })?.code;
      },
    },
  ],
  resolve: {
    alias: {
      "react-native-mmkv": fileURLToPath(
        new URL("test/react-native-mmkv-stub.ts", import.meta.url),
      ),
      "react-native": fileURLToPath(new URL("test/react-native-stub.ts", import.meta.url)),
    },
  },
  test: {
    globalSetup: ["../../scripts/test-deadline.mjs"],
    include: ["test/**/*.test.ts"],
  },
});
