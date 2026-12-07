import { Button } from "@ctxmoor/ui/components/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@ctxmoor/ui/components/dropdown-menu";
import { Check, Languages } from "lucide-react";

import { SUPPORTED_LOCALES, useI18n } from "@/lib/i18n";

export function LanguageToggle() {
	const { locale, setLocale, t } = useI18n();

	return (
		<DropdownMenu>
			<DropdownMenuTrigger render={<Button variant="outline" size="icon" />}>
				<Languages className="h-[1.2rem] w-[1.2rem]" />
				<span className="sr-only">{t("common.switchLanguage")}</span>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end">
				{SUPPORTED_LOCALES.map((option) => (
					<DropdownMenuItem
						key={option.value}
						onClick={() => {
							if (locale === option.value) return;
							setLocale(option.value);
						}}
					>
						{option.label}
						{locale === option.value ? (
							<Check className="ml-auto size-4" />
						) : null}
					</DropdownMenuItem>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
