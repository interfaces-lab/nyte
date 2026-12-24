import { base } from "../sample.mjs";

const page = (name, id, rest = {}) => ({ ...base, name, page: `settings.html?page=${id}`, width: 860, height: 640, ...rest });

export default [page("settings-general", "general", { surface: "desktop-settings/General settings page", actions: {} })];
