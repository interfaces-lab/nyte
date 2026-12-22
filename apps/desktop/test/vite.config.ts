import { defineConfig } from "vite";
import app from "../vite.config.ts";

export default defineConfig({ ...app, root: import.meta.dirname, base: "./", build: {} });
