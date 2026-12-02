import { polarClient } from "@polar-sh/better-auth/client";
import { adminClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { ENV } from "../env";

export const authClient = createAuthClient({
	baseURL: ENV.VITE_AUTH_URL ?? ENV.VITE_SERVER_URL,
	plugins: [adminClient(), polarClient()],
});
