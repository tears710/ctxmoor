import { Button } from "@open-workbench/ui/components/button";
import { Input } from "@open-workbench/ui/components/input";
import { Label } from "@open-workbench/ui/components/label";
import { useForm } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";
import { UserPlus } from "lucide-react";
import { toast } from "sonner";
import z from "zod";

import { captureAnalyticsEvent, identifyAnalyticsUser } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";

import Loader from "./loader";
import SocialAuthButtons from "./social-auth-buttons";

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
						toast.success("Sign up successful");
					},
					onError: (error) => {
						toast.error(error.error.message || error.error.statusText);
					},
				},
			);
		},
		validators: {
			onSubmit: z.object({
				name: z.string().min(2, "Name must be at least 2 characters"),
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
					<UserPlus className="size-5" />
				</div>
				<h1 className="font-heading text-2xl font-semibold tracking-tight">
					Create your account
				</h1>
				<p className="text-muted-foreground text-xs">
					One workspace for auth, billing and AI.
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
					<form.Field name="name">
						{(field) => (
							<div className="space-y-2">
								<Label htmlFor={field.name}>Name</Label>
								<Input
									id={field.name}
									name={field.name}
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
					<form.Field name="email">
						{(field) => (
							<div className="space-y-2">
								<Label htmlFor={field.name}>Email</Label>
								<Input
									id={field.name}
									name={field.name}
									type="email"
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
							{isSubmitting ? "Submitting..." : "Sign Up"}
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
					Already have an account? Sign In
				</Button>
			</div>
		</div>
	);
}
