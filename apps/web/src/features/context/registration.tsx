import type { AgentKind, Scope } from "@ctxmoor/core";
import { useState } from "react";
import { mutate, useWriter } from "./api";
import type { ScanCandidate, ToolDefinition } from "./types";
import {
	Button,
	Check,
	ConfirmButton,
	Field,
	Input,
	Metadata,
	Notice,
	ScopeEditor,
	Select,
	validateScopes,
} from "./ui";
export function Registration({
	candidate,
	initialType,
}: {
	candidate?: ScanCandidate;
	initialType?: "agent" | "skill" | "mcp";
}) {
	const [type, setType] = useState<string>(
		initialType ??
			(candidate?.kind === "mcp"
				? "mcp"
				: candidate?.kind === "agent"
					? "agent"
					: "skill"),
	);
	const [name, setName] = useState(candidate?.name ?? "");
	const [version, setVersion] = useState(candidate?.version ?? "");
	const [sourcePath, setSourcePath] = useState(candidate?.sourcePath ?? "");
	const [kind, setKind] = useState<AgentKind>(candidate?.agentKind ?? "qoder");
	const [compatible, setCompatible] = useState<AgentKind[]>([]);
	const [scopes, setScopes] = useState<Scope[]>([]);
	const [toolRequired, setToolRequired] = useState(false);
	const [credentialRequired, setCredentialRequired] = useState(false);
	const [transport, setTransport] = useState<"http" | "stdio">("http");
	const [endpoint, setEndpoint] = useState("");
	const [command, setCommand] = useState("");
	const [args, setArgs] = useState("");
	const [credentialId, setCredentialId] = useState("");
	const [tools, setTools] = useState<ToolDefinition[]>([]);
	const writer = useWriter();
	const dependencies = { toolRequired, credentialRequired };
	const summary = {
		type,
		name,
		version,
		sourcePath,
		kind,
		compatibleAgents: compatible,
		scopes,
		dependencies,
		...(type === "mcp"
			? {
					transport,
					endpoint: transport === "http" ? endpoint : undefined,
					command: transport === "stdio" ? command : undefined,
					argumentCount: args.split("\n").filter(Boolean).length,
					credentialId,
					tools,
				}
			: {}),
	};
	async function submit() {
		return writer.run(async () => {
			if (!name.trim()) throw new Error("请填写名称");
			if (type === "agent")
				return mutate("agents.register", {
					kind,
					name: name.trim(),
					...(version.trim() ? { version: version.trim() } : {}),
					...(sourcePath.trim() ? { configPath: sourcePath.trim() } : {}),
				});
			if (!version.trim()) throw new Error("请填写真实版本");
			if (type === "skill") {
				validateScopes(scopes);
				if (!compatible.length || !sourcePath.trim())
					throw new Error("请选择兼容 Agent 并填写来源路径");
				return mutate("capabilities.registerSkill", {
					name: name.trim(),
					version: version.trim(),
					sourcePath: sourcePath.trim(),
					compatibleAgents: compatible,
					manifest: { scopes, dependencies },
				});
			}
			if (!tools.length) throw new Error("请声明至少一个工具及其范围");
			tools.forEach((tool) => {
				if (!tool.name.trim()) throw new Error("工具名称不能为空");
				validateScopes(tool.scopes);
			});
			return mutate("capabilities.registerMcp", {
				name: name.trim(),
				version: version.trim(),
				transport,
				...(transport === "http"
					? { endpoint: endpoint.trim() }
					: {
							command: {
								command: command.trim(),
								args: args.split("\n").filter(Boolean),
							},
						}),
				tools,
				...(credentialId ? { credentialId } : {}),
			});
		}, "已注册；能力仍需评测、授权与实际调用");
	}
	return (
		<div className="ctx-stack">
			{!candidate && !initialType && (
				<Field label="注册类型">
					<Select
						label="注册类型"
						value={type}
						onChange={setType}
						options={[
							{ value: "skill", label: "Skill" },
							{ value: "mcp", label: "MCP Server" },
							{ value: "agent", label: "Agent" },
						]}
					/>
				</Field>
			)}
			<div className="ctx-grid">
				<Field label="名称">
					<Input
						aria-label="注册名称"
						value={name}
						onChange={(event) => setName(event.target.value)}
					/>
				</Field>
				<Field label="版本（Agent 可选）">
					<Input
						aria-label="注册版本"
						value={version}
						onChange={(event) => setVersion(event.target.value)}
					/>
				</Field>
			</div>
			{type !== "mcp" && (
				<Field label={type === "skill" ? "Skill 来源目录" : "配置路径（可选）"}>
					<Input
						aria-label="来源路径"
						value={sourcePath}
						onChange={(event) => setSourcePath(event.target.value)}
					/>
				</Field>
			)}
			{type === "agent" && (
				<Field label="客户端类型">
					<Select
						label="客户端类型"
						value={kind}
						onChange={(value) => setKind(value as AgentKind)}
						options={[
							{ value: "qoder", label: "Qoder" },
							{ value: "claude_code", label: "Claude Code" },
							{ value: "codex", label: "Codex" },
						]}
					/>
				</Field>
			)}
			{type === "skill" && (
				<>
					<div className="ctx-inline">
						{(["qoder", "claude_code", "codex"] as const).map((agentKind) => (
							<Check
								key={agentKind}
								checked={compatible.includes(agentKind)}
								onChange={(checked) =>
									setCompatible(
										checked
											? [...compatible, agentKind]
											: compatible.filter((item) => item !== agentKind),
									)
								}
							>
								{agentKind}
							</Check>
						))}
					</div>
					<ScopeEditor value={scopes} onChange={setScopes} />
					<div className="ctx-inline">
						<Check checked={toolRequired} onChange={setToolRequired}>
							需要工具依赖
						</Check>
						<Check
							checked={credentialRequired}
							onChange={setCredentialRequired}
						>
							需要凭据依赖
						</Check>
					</div>
				</>
			)}
			{type === "mcp" && (
				<>
					<Field label="传输方式">
						<Select
							label="传输方式"
							value={transport}
							onChange={(value) => setTransport(value as "http" | "stdio")}
							options={[
								{ value: "http", label: "HTTP" },
								{ value: "stdio", label: "stdio" },
							]}
						/>
					</Field>
					{transport === "http" ? (
						<Field label="端点 URL（不得含凭据）">
							<Input
								aria-label="MCP 端点"
								value={endpoint}
								onChange={(event) => setEndpoint(event.target.value)}
								type="url"
							/>
						</Field>
					) : (
						<>
							<Field label="可执行文件（不接受 Shell 表达式）">
								<Input
									aria-label="可执行文件"
									value={command}
									onChange={(event) => setCommand(event.target.value)}
								/>
							</Field>
							<Field label="参数（每行一个，不得含 secret 或 env 值）">
								<textarea
									aria-label="命令参数"
									value={args}
									onChange={(event) => setArgs(event.target.value)}
								/>
							</Field>
						</>
					)}
					<Field label="凭据绑定 ID（可选，不填写定位符）">
						<Input
							aria-label="凭据绑定 ID"
							value={credentialId}
							onChange={(event) => setCredentialId(event.target.value)}
						/>
					</Field>
					{tools.map((tool, index) => (
						<fieldset key={index} className="ctx-scope-row">
							<legend>工具 {index + 1}</legend>
							<Field label="工具名称">
								<Input
									aria-label={`工具 ${index + 1} 名称`}
									value={tool.name}
									onChange={(event) =>
										setTools(
											tools.map((item, i) =>
												i === index
													? { ...item, name: event.target.value }
													: item,
											),
										)
									}
								/>
							</Field>
							<ScopeEditor
								value={tool.scopes}
								onChange={(value) =>
									setTools(
										tools.map((item, i) =>
											i === index ? { ...item, scopes: value } : item,
										),
									)
								}
							/>
							<Check
								checked={tool.dependencies.credentialRequired}
								onChange={(checked) =>
									setTools(
										tools.map((item, i) =>
											i === index
												? {
														...item,
														dependencies: {
															...item.dependencies,
															credentialRequired: checked,
														},
													}
												: item,
										),
									)
								}
							>
								此工具需要凭据
							</Check>
							<Button
								variant="ghost"
								size="sm"
								onClick={() => setTools(tools.filter((_, i) => i !== index))}
							>
								移除工具
							</Button>
						</fieldset>
					))}
					<Button
						variant="outline"
						size="sm"
						onClick={() =>
							setTools([
								...tools,
								{
									name: "",
									scopes: [],
									dependencies: {
										toolRequired: false,
										credentialRequired: false,
									},
								},
							])
						}
					>
						添加工具声明
					</Button>
				</>
			)}
			{writer.error && <Notice danger>{writer.error}</Notice>}
			<ConfirmButton
				label="核对并注册"
				diff={
					<>
						<Notice>新增注册记录，不自动授予权限；仅登记所选范围。</Notice>
						<Metadata value={summary} />
					</>
				}
				disabled={writer.pending}
				onConfirm={submit}
			/>
		</div>
	);
}
