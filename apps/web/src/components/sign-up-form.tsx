import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { Label } from "@ctxmoor/ui/components/label";
import { useForm } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";
import { UserPlus } from "lucide-react";
import { toast } from "sonner";

import { captureAnalyticsEvent, identifyAnalyticsUser } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";
import { useT } from "@/lib/i18n";

import Loader from "./loader";
import SocialAuthButtons from "./social-auth-buttons";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validationMessage(error: unknown): string | undefined {
	if (typeof error === "string") return error;
	if (error && typeof error === "object" && "message" in error) {
		const message = (error as { message?: unknown }).message;
		return typeof message === "string" ? message : undefined;
	}
	return undefined;
}

export default function SignUpForm({
	onSwitchToSignIn,
	callbackURL,
}: {
	onSwitchToSignIn: () => void;
	callbackURL?: string;
}) {
	const navigate = useNavigate({
		from: "/",
	});
	const t = useT();
	const { isPending } = authClient.useSession();

	const form = useForm({
		defaultValues: {
			email: "",
			password: "",
			name: "",
		},
		onSubmit: async ({ value }) => {
			await authClient.signUp.email(
				{
					email: value.email,
					password: value.password,
					name: value.name,
				},
				{
					onSuccess: (ctx) => {
						identifyAnalyticsUser(ctx.data.user);
						captureAnalyticsEvent("sign_up_completed", { method: "email" });
						navigate({
							to: "/dashboard",
						});
						toast.success(t("auth.signUp.successToast"));
					},
					onError: (error) => {
						toast.error(error.error.message || error.error.statusText);
					},
				},
			);
		},
	});

	if (isPending) {
		return <Loader />;
	}

	return (
		<div className="glass-card hero-ring p-6 sm:p-7">
			<div className="mb-6 space-y-2.5 text-center">
				<div className="border-border/60 bg-card/50 text-primary mx-auto grid size-11 place-items-center rounded-2xl border shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]">
					<UserPlus className="size-5" />
				</div>
				<h1 className="font-heading text-2xl font-semibold tracking-tight">
					{t("auth.signUp.title")}
				</h1>
				<p className="text-muted-foreground text-xs">
					{t("auth.signUp.subtitle")}
				</p>
			</div>

			<SocialAuthButtons callbackURL={callbackURL} />

			<form
				onSubmit={(e) => {
					e.preventDefault();
					e.stopPropagation();
					form.handleSubmit();
				}}
				className="mt-5 space-y-4"
			>
				<div>
					<form.Field
						name="name"
						validators={{
							onSubmit: ({ value }) =>
								value.trim().length < 2
									? t("auth.signUp.errors.nameMin")
									: undefined,
						}}
					>
						{(field) => (
							<div className="space-y-2">
								<Label htmlFor={field.name}>{t("auth.signUp.name")}</Label>
								<Input
									id={field.name}
									name={field.name}
									value={field.state.value}
									onBlur={field.handleBlur}
									onChange={(e) => field.handleChange(e.target.value)}
								/>
								{field.state.meta.errors.map((error) => {
									const message = validationMessage(error);
									if (!message) return null;
									return (
										<p key={message} className="text-destructive text-[11px]">
											{message}
										</p>
									);
								})}
							</div>
						)}
					</form.Field>
				</div>

				<div>
					<form.Field
						name="email"
						validators={{
							onSubmit: ({ value }) =>
								EMAIL_PATTERN.test(value)
									? undefined
									: t("auth.signUp.errors.emailInvalid"),
						}}
					>
						{(field) => (
							<div className="space-y-2">
								<Label htmlFor={field.name}>{t("auth.signUp.email")}</Label>
								<Input
									id={field.name}
									name={field.name}
									type="email"
									value={field.state.value}
									onBlur={field.handleBlur}
									onChange={(e) => field.handleChange(e.target.value)}
								/>
								{field.state.meta.errors.map((error) => {
									const message = validationMessage(error);
									if (!message) return null;
									return (
										<p key={message} className="text-destructive text-[11px]">
											{message}
										</p>
									);
								})}
							</div>
						)}
					</form.Field>
				</div>

				<div>
					<form.Field
						name="password"
						validators={{
							onSubmit: ({ value }) =>
								value.length < 8
									? t("auth.signUp.errors.passwordMin")
									: undefined,
						}}
					>
						{(field) => (
							<div className="space-y-2">
								<Label htmlFor={field.name}>{t("auth.signUp.password")}</Label>
								<Input
									id={field.name}
									name={field.name}
									type="password"
									value={field.state.value}
									onBlur={field.handleBlur}
									onChange={(e) => field.handleChange(e.target.value)}
								/>
								{field.state.meta.errors.map((error) => {
									const message = validationMessage(error);
									if (!message) return null;
									return (
										<p key={message} className="text-destructive text-[11px]">
											{message}
										</p>
									);
								})}
							</div>
						)}
					</form.Field>
				</div>

				<form.Subscribe
					selector={(state) => ({
						canSubmit: state.canSubmit,
						isSubmitting: state.isSubmitting,
					})}
				>
					{({ canSubmit, isSubmitting }) => (
						<Button
							type="submit"
							className="w-full"
							disabled={!canSubmit || isSubmitting}
						>
							{isSubmitting
								? t("auth.signUp.submitting")
								: t("auth.signUp.submit")}
						</Button>
					)}
				</form.Subscribe>
			</form>

			<div className="mt-4 text-center">
				<Button
					variant="link"
					onClick={onSwitchToSignIn}
					className="text-muted-foreground hover:text-foreground text-xs"
				>
					{t("auth.signUp.switchToSignIn")}
				</Button>
			</div>
		</div>
	);
}
