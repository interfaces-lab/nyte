import { eslintCompatPlugin } from "@oxlint/plugins";

import { folderOrderRule } from "./rules/folder-order.ts";
import { noAppIdentityRule } from "./rules/no-app-identity.ts";
import { noComments } from "./rules/no-comments.ts";
import { noCrossPackageRelativeImportsRule } from "./rules/no-cross-package-relative-imports.ts";
import { noDirectEffectRule } from "./rules/no-direct-effect.ts";
import { noFilmStillsRule } from "./rules/no-film-stills.ts";
import { noHashPrivateRule } from "./rules/no-hash-private.ts";
import { noIsHelperNamesRule } from "./rules/no-is-helper-names.ts";
import { noOfLookupNamesRule } from "./rules/no-of-lookup-names.ts";
import { noOneOffBooleanHelpersRule } from "./rules/no-one-off-boolean-helpers.ts";
import { noSentinelUnionsRule } from "./rules/no-sentinel-unions.ts";
import { noSnakeCaseFieldsRule } from "./rules/no-snake-case-fields.ts";
import { requireSuppressionReasonRule } from "./rules/require-suppression-reason.ts";

const nyteCodePlugin = eslintCompatPlugin({
  meta: { name: "nyte-code" },
  rules: {
    "folder-order": folderOrderRule,
    "no-app-identity": noAppIdentityRule,
    "no-comments": noComments,
    "no-cross-package-relative-imports": noCrossPackageRelativeImportsRule,
    "no-direct-effect": noDirectEffectRule,
    "no-film-stills": noFilmStillsRule,
    "no-hash-private": noHashPrivateRule,
    "no-is-helper-names": noIsHelperNamesRule,
    "no-of-lookup-names": noOfLookupNamesRule,
    "no-one-off-boolean-helpers": noOneOffBooleanHelpersRule,
    "no-sentinel-unions": noSentinelUnionsRule,
    "no-snake-case-fields": noSnakeCaseFieldsRule,
    "require-suppression-reason": requireSuppressionReasonRule,
  },
});

export default nyteCodePlugin;
