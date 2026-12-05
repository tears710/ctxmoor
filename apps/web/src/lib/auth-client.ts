import { polarClient } from "@polar-sh/better-auth/client";
import { adminClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { isTauri } from "./desktop";

export const authClient = createAuthClient({
	baseURL: isTauri() ? "http://127.0.0.1:8787" : undefined,
	plugins: [adminClient(), polarClient()],
});
