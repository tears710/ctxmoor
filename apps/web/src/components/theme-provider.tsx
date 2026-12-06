import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useState,
} from "react";

interface ThemeProviderProps {
	children: ReactNode;
	attribute?: "class";
	defaultTheme?: string;
	disableTransitionOnChange?: boolean;
	storageKey?: string;
}

export function ThemeProvider({
	children,
	attribute = "class",
	defaultTheme = "light",
	disableTransitionOnChange = false,
	storageKey = "theme",
}: ThemeProviderProps) {
	const [theme, setThemeState] = useState(defaultTheme);

	useEffect(() => {
		const storedTheme = window.localStorage.getItem(storageKey);
		if (
			storedTheme === "light" ||
			storedTheme === "dark" ||
			storedTheme === "system"
		) {
			setThemeState(storedTheme);
		}
	}, [storageKey]);

	useEffect(() => {
		if (attribute !== "class") return;
		const root = document.documentElement;
		const resolvedTheme =
			theme === "system"
				? window.matchMedia("(prefers-color-scheme: dark)").matches
					? "dark"
					: "light"
				: theme;
		root.classList.add(resolvedTheme);
		root.style.colorScheme = resolvedTheme;
	}, [attribute, theme]);

	useEffect(() => {
		if (!disableTransitionOnChange) return;
		const style = document.createElement("style");
		style.textContent =
			"*,*::before,*::after{-webkit-transition:none!important;-moz-transition:none!important;-o-transition:none!important;-ms-transition:none!important;transition:none!important}";
		document.head.appendChild(style);
		requestAnimationFrame(() => {
			document.head.removeChild(style);
		});
	}, [disableTransitionOnChange]);

	function setTheme(nextTheme: "light" | "dark" | "system") {
		window.localStorage.setItem(storageKey, nextTheme);
		setThemeState(nextTheme);
	}

	return (
		<ThemeContext.Provider
			value={{
				theme,
				resolvedTheme:
					theme === "system"
						? window.matchMedia("(prefers-color-scheme: dark)").matches
							? "dark"
							: "light"
						: theme,
				setTheme,
			}}
		>
			{children}
		</ThemeContext.Provider>
	);
}

const ThemeContext = createContext<{
	theme: string;
	resolvedTheme: string;
	setTheme: (theme: "light" | "dark" | "system") => void;
}>({
	theme: "light",
	resolvedTheme: "light",
	setTheme: () => {},
});

export function useTheme() {
	return useContext(ThemeContext);
}
