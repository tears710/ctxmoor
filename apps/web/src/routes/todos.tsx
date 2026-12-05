import { Button } from "@ctxmoor/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@ctxmoor/ui/components/card";
import { Checkbox } from "@ctxmoor/ui/components/checkbox";
import { Input } from "@ctxmoor/ui/components/input";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { ClipboardList, Loader2, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";

import { authClient } from "@/lib/auth-client";
import { trpc, trpcClient } from "@/utils/trpc";

type TodoId = number;

export const Route = createFileRoute("/todos")({
	component: TodosRoute,
	beforeLoad: async () => {
		const { data: session } = await authClient.getSession();
		if (!session) throw redirect({ to: "/login", search: { next: "/todos" } });
		return { session };
	},
});

function TodosRoute() {
	const { session } = Route.useRouteContext();
	const [newTodoText, setNewTodoText] = useState("");

	const todos = useQuery({
		queryKey: ["todos", session.user.id],
		queryFn: () => trpcClient.todo.getAll.query(),
	});
	const createMutation = useMutation(
		trpc.todo.create.mutationOptions({
			onSuccess: () => {
				todos.refetch();
				setNewTodoText("");
			},
		}),
	);
	const toggleMutation = useMutation(
		trpc.todo.toggle.mutationOptions({
			onSuccess: () => {
				todos.refetch();
			},
		}),
	);
	const deleteMutation = useMutation(
		trpc.todo.delete.mutationOptions({
			onSuccess: () => {
				todos.refetch();
			},
		}),
	);

	const handleAddTodo = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		if (newTodoText.trim()) {
			createMutation.mutate({ text: newTodoText });
		}
	};

	const handleToggleTodo = (id: TodoId, completed: boolean) => {
		toggleMutation.mutate({ id, completed: !completed });
	};

	const handleDeleteTodo = (id: TodoId) => {
		deleteMutation.mutate({ id });
	};

	return (
		<div className="mx-auto w-full max-w-xl px-4 py-10">
			<div className="mb-6">
				<p className="text-muted-foreground text-[10px] font-medium tracking-[0.2em] uppercase">
					Workspace
				</p>
				<h1 className="font-heading mt-2 text-3xl font-semibold tracking-tight">
					Todos
				</h1>
				<p className="text-muted-foreground mt-2 text-sm/relaxed">
					A small, fast list for the next things worth doing.
				</p>
			</div>

			<Card className="hero-ring">
				<CardHeader>
					<CardTitle className="flex items-center gap-2">
						<ClipboardList className="text-primary size-4" />
						Today&apos;s list
					</CardTitle>
					<CardDescription>
						{todos.data?.length
							? `${todos.data.filter((todo) => !todo.completed).length} open · ${todos.data.filter((todo) => todo.completed).length} done`
							: "Add your first task below."}
					</CardDescription>
				</CardHeader>
				<CardContent>
					<form
						onSubmit={handleAddTodo}
						className="mb-6 flex items-center gap-2"
					>
						<Input
							maxLength={1000}
							value={newTodoText}
							onChange={(e) => setNewTodoText(e.target.value)}
							placeholder="Add a new task..."
							disabled={createMutation.isPending}
							className="flex-1"
						/>
						<Button
							type="submit"
							disabled={createMutation.isPending || !newTodoText.trim()}
						>
							{createMutation.isPending ? (
								<Loader2 className="h-4 w-4 animate-spin" />
							) : (
								<>
									<Plus className="size-3.5" />
									Add
								</>
							)}
						</Button>
					</form>

					{todos.isLoading ? (
						<div className="flex justify-center py-4">
							<Loader2 className="text-primary h-6 w-6 animate-spin" />
						</div>
					) : todos.data?.length === 0 ? (
						<div className="border-border/70 rounded-2xl border border-dashed px-6 py-10 text-center">
							<div className="border-border/60 bg-card/40 text-muted-foreground mx-auto grid size-11 place-items-center rounded-2xl border">
								<ClipboardList className="size-5" />
							</div>
							<p className="mt-3 text-sm font-medium">Nothing here yet</p>
							<p className="text-muted-foreground mt-1 text-[11px]">
								Add a task above to get the day moving.
							</p>
						</div>
					) : (
						<ul className="space-y-2">
							{todos.data?.map((todo) => (
								<li
									key={todo.id}
									className="glass-row group hover:border-border flex items-center justify-between rounded-xl px-3 py-2.5 transition-colors"
								>
									<div className="flex items-center gap-2.5">
										<Checkbox
											checked={todo.completed}
											onCheckedChange={() =>
												handleToggleTodo(todo.id, todo.completed)
											}
											id={`todo-${todo.id}`}
										/>
										<label
											htmlFor={`todo-${todo.id}`}
											className={`text-sm transition-colors ${
												todo.completed
													? "text-muted-foreground line-through"
													: "text-foreground"
											}`}
										>
											{todo.text}
										</label>
									</div>
									<Button
										variant="ghost"
										size="icon"
										onClick={() => handleDeleteTodo(todo.id)}
										aria-label="Delete todo"
										className="text-muted-foreground hover:text-destructive opacity-60 transition-opacity group-hover:opacity-100"
									>
										<Trash2 className="h-4 w-4" />
									</Button>
								</li>
							))}
						</ul>
					)}
				</CardContent>
			</Card>
		</div>
	);
}
