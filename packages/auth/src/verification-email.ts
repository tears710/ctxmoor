import { APIError } from "better-auth/api";
import nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import type { AuthConfig } from "./index";

type TransportFactory = (options: SMTPTransport.Options) => {
	sendMail: (message: {
		from: string;
		to: string;
		subject: string;
		text: string;
	}) => Promise<{ accepted: unknown[]; rejected: unknown[] }>;
};

export function createVerificationEmailSender(
	env: Pick<
		AuthConfig,
		"SMTP_HOST" | "SMTP_PORT" | "SMTP_USER" | "SMTP_PASS" | "SMTP_FROM"
	>,
	createTransport: TransportFactory = nodemailer.createTransport,
) {
	return async ({ user, url }: { user: { email: string }; url: string }) => {
		const {
			SMTP_HOST: host,
			SMTP_PORT: port,
			SMTP_USER: userName,
			SMTP_PASS: pass,
			SMTP_FROM: from,
		} = env;
		if (
			!host?.trim() ||
			!userName?.trim() ||
			!pass ||
			!from?.trim() ||
			/[\r\n]/.test(from) ||
			!port ||
			!Number.isInteger(port) ||
			port < 1 ||
			port > 65535
		) {
			throw new APIError("SERVICE_UNAVAILABLE", {
				code: "SMTP_NOT_CONFIGURED",
				message:
					"Email verification is unavailable: configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM",
			});
		}
		try {
			const transport = createTransport({
				host,
				port,
				secure: port === 465,
				requireTLS: port !== 465,
				tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
				auth: { user: userName, pass },
				logger: false,
				debug: false,
			});
			// Do not log the URL/token or detach this promise in serverless handlers.
			const sent = await transport.sendMail({
				from,
				to: user.email,
				subject: "Verify your email",
				text: `Verify your email by opening this link:\n\n${url}\n\nIf you did not request this email, you can ignore it.`,
			});
			if (!sent.accepted.length || sent.rejected.length)
				throw new Error("Recipient rejected");
		} catch {
			// SMTP errors can contain credentials or message content; never expose them.
			throw new APIError("SERVICE_UNAVAILABLE", {
				code: "SMTP_SEND_FAILED",
				message:
					"Verification email could not be sent; please retry or contact support",
			});
		}
	};
}
