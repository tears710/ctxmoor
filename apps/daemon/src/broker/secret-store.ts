import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";

export interface SecretStore {
	set(service: string, account: string, value: string): Promise<void>;
	get(service: string, account: string): Promise<string>;
	remove(service: string, account: string): Promise<void>;
}

function security(args: string[]): Promise<string> {
	return new Promise((resolve, reject) => {
		try {
			execFile("/usr/bin/security", args, { encoding: "utf8", timeout: 10_000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
				if (error) reject(new Error("Secret storage unavailable"));
				else resolve(stdout);
			});
		} catch {
			reject(new Error("Secret storage unavailable"));
		}
	});
}

function locator(service: string, account: string): void {
	if (!service || !account || service.includes("\0") || account.includes("\0")) {
		throw new Error("Invalid secret storage reference");
	}
}

export class KeychainSecretStore implements SecretStore {
	async set(service: string, account: string, value: string): Promise<void> {
		locator(service, account);
		if (!value || value.includes("\0")) throw new Error("Invalid credential value");
		await security(["add-generic-password", "-s", service, "-a", account, "-w", value]);
	}

	async get(service: string, account: string): Promise<string> {
		locator(service, account);
		const value = (await security(["find-generic-password", "-s", service, "-a", account, "-w"])).replace(/\r?\n$/, "");
		if (!value) throw new Error("Secret storage unavailable");
		return value;
	}

	async remove(service: string, account: string): Promise<void> {
		locator(service, account);
		await security(["delete-generic-password", "-s", service, "-a", account]);
	}
}

export class FileSecretStore implements SecretStore {
	#directory: string;

	constructor(directory: string, environment: "test") {
		if (environment !== "test" || process.env.NODE_ENV === "production") {
			throw new Error("File secret storage is test-only");
		}
		this.#directory = resolve(directory);
	}

	async #path(service: string, account: string): Promise<string> {
		locator(service, account);
		if (process.env.NODE_ENV === "production") throw new Error("File secret storage is test-only");
		await mkdir(this.#directory, { recursive: true, mode: 0o700 });
		const stat = await lstat(this.#directory);
		if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077)) {
			throw new Error("Secret storage unavailable");
		}
		const hash = createHash("sha256").update(service).update("\0").update(account).digest("hex");
		return join(this.#directory, `${hash}.secret`);
	}

	async set(service: string, account: string, value: string): Promise<void> {
		try {
			const path = await this.#path(service, account);
			const file = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
			try {
				const stat = await file.stat();
				if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077)) throw new Error("Secret storage unavailable");
				await file.truncate(0);
				await file.writeFile(value, "utf8");
			} finally {
				await file.close();
			}
		} catch {
			throw new Error("Secret storage unavailable");
		}
	}

	async get(service: string, account: string): Promise<string> {
		try {
			const file = await open(await this.#path(service, account), constants.O_RDONLY | constants.O_NOFOLLOW);
			try {
				const stat = await file.stat();
				if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077)) throw new Error("Secret storage unavailable");
				return await file.readFile("utf8");
			} finally {
				await file.close();
			}
		} catch {
			throw new Error("Secret storage unavailable");
		}
	}

	async remove(service: string, account: string): Promise<void> {
		try {
			await unlink(await this.#path(service, account));
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("Secret storage unavailable");
		}
	}
}
