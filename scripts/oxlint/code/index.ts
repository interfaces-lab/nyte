import { eslintCompatPlugin } from "@oxlint/plugins";

import { noAppIdentityRule } from "./rules/no-app-identity.ts";
import { noComments } from "./rules/no-comments.ts";
import { noCrossPackageRelativeImportsRule } from "./rules/no-cross-package-relative-imports.ts";
import { noCrossSurfaceImportsRule } from "./rules/no-cross-surface-imports.ts";
import { noDirectEffectRule } from "./rules/no-direct-effect.ts";
import { noHashPrivateRule } from "./rules/no-hash-private.ts";
import { noIsHelperNamesRule } from "./rules/no-is-helper-names.ts";
import { noOfLookupNamesRule } from "./rules/no-of-lookup-names.ts";
import { noOneOffBooleanHelpersRule } from "./rules/no-one-off-boolean-helpers.ts";
import { noSentinelUnionsRule } from "./rules/no-sentinel-unions.ts";
import { requireSuppressionReasonRule } from "./rules/require-suppression-reason.ts";

const nyteCodePlugin = eslintCompatPlugin({
  meta: { name: "nyte-code" },
  rules: {
    "no-app-identity": noAppIdentityRule,
    "no-comments": noComments,
    "no-cross-package-relative-imports": noCrossPackageRelativeImportsRule,
    "no-cross-surface-imports": noCrossSurfaceImportsRule,
    "no-direct-effect": noDirectEffectRule,
    "no-hash-private": noHashPrivateRule,
    "no-is-helper-names": noIsHelperNamesRule,
    "no-of-lookup-names": noOfLookupNamesRule,
    "no-one-off-boolean-helpers": noOneOffBooleanHelpersRule,
    "no-sentinel-unions": noSentinelUnionsRule,
    "require-suppression-reason": requireSuppressionReasonRule,
  },
});

export default nyteCodePlugin;
