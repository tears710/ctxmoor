import { ENV } from "../env";

/**
 * cloud: the console requires a Better Auth session.
 * local: the console trusts the daemon owner binding and skips the cloud session.
 */
export const AUTH_MODE = ENV.VITE_CTXMOOR_AUTH_MODE;

export const isLocalAuthMode = AUTH_MODE === "local";
