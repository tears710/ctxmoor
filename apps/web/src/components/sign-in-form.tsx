import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { Label } from "@ctxmoor/ui/components/label";
import { useForm } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";
import { LogIn } from "lucide-react";
import { toast } from "sonner";
import z from "zod";

import { captureAnalyticsEvent, identifyAnalyticsUser } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";

import Loader from "./loader";
import SocialAuthButtons from "./social-auth-buttons";

export default function SignInForm({
	onSwitchToSignUp,
	onSuccess,
	callbackURL,
}: {
	onSwitchToSignUp: () => void;
	onSuccess?: () => void;
	callbackURL?: string;
}) {
	const navigate = useNavigate({
		from: "/",
	});
	const { isPending } = authClient.useSession();

	const form = useForm({
		defaultValues: {
			email: "",
			password: "",
		},
		onSubmit: async ({ value }) => {
			await authClient.signIn.email(
				{
					email: value.email,
					password: value.password,
				},
				{
					onSuccess: (ctx) => {
						identifyAnalyticsUser(ctx.data.user);
						captureAnalyticsEvent("sign_in_completed", {
							method: "email",
						});
						if (onSuccess) {
							onSuccess();
							toast.success("Sign in successful");
							return;
						}
						navigate({
							to: "/dashboard",
						});
						toast.success("Sign in successful");
					},
					onError: (error) => {
						toast.error(error.error.message || error.error.statusText);
					},
				},
			);
		},
		validators: {
			onSubmit: z.object({
				email: z.email("Invalid email address"),
				password: z.string().min(8, "Password must be at least 8 characters"),
			}),
		},
	});

	if (isPending) {
		return <Loader />;
	}

	return (
		<div className="glass-card hero-ring p-6 sm:p-7">
			<div className="mb-6 space-y-2.5 text-center">
				<div className="border-border/60 bg-card/50 text-primary mx-auto grid size-11 place-items-center rounded-2xl border shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]">
					<LogIn className="size-5" />
				</div>
				<h1 className="font-heading text-2xl font-semibold tracking-tight">
					Welcome back
				</h1>
				<p className="text-muted-foreground text-xs">
					Sign in to continue to your dashboard.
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
					<form.Field name="email">
						{(field) => (
							<div className="space-y-2">
								<Label htmlFor={field.name}>Email</Label>
								<Input
									id={field.name}
									name={field.name}
									type="email"
									autoComplete="email"
									spellCheck={false}
									value={field.state.value}
									onBlur={field.handleBlur}
									onChange={(e) => field.handleChange(e.target.value)}
								/>
								{field.state.meta.errors.map((error) => (
									<p
										key={error?.message}
										className="text-destructive text-[11px]"
									>
										{error?.message}
									</p>
								))}
							</div>
						)}
					</form.Field>
				</div>

				<div>
					<form.Field name="password">
						{(field) => (
							<div className="space-y-2">
								<Label htmlFor={field.name}>Password</Label>
								<Input
									id={field.name}
									name={field.name}
									type="password"
									autoComplete="current-password"
									value={field.state.value}
									onBlur={field.handleBlur}
									onChange={(e) => field.handleChange(e.target.value)}
								/>
								{field.state.meta.errors.map((error) => (
									<p
										key={error?.message}
										className="text-destructive text-[11px]"
									>
										{error?.message}
									</p>
								))}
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
							{isSubmitting ? "Submitting..." : "Sign In"}
						</Button>
					)}
				</form.Subscribe>
			</form>

			<div className="mt-4 text-center">
				<Button
					variant="link"
					onClick={onSwitchToSignUp}
					className="text-muted-foreground hover:text-foreground text-xs"
				>
					Need an account? Sign Up
				</Button>
			</div>
		</div>
	);
}
