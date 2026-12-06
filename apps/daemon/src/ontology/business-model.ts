/**
 * Business ontology blueprint. Technical capabilities (agents / skills / MCP)
 * describe what the platform can do; this blueprint describes the business
 * objects those capabilities operate on. The blueprint is a contract only:
 * entities are still plain rows with attributes, scopes and evidence.
 */

export interface BusinessAttribute {
	name: string;
	label: string;
	required?: boolean;
}

export interface BusinessEntityType {
	type: string;
	label: string;
	description: string;
	domain: string;
	attributes: BusinessAttribute[];
}

export interface BusinessRelationType {
	type: string;
	label: string;
	description: string;
	domain: string;
	from: string[];
	to: string[];
}

export interface BusinessDomain {
	id: string;
	label: string;
	description: string;
}

export const BUSINESS_DOMAINS: BusinessDomain[] = [
	{
		id: "customer",
		label: "客户经营",
		description: "客户、联系人、商机与拜访活动",
	},
	{
		id: "delivery",
		label: "项目交付",
		description: "项目、合同与交付物",
	},
	{
		id: "offering",
		label: "产品与方案",
		description: "产品与解决方案",
	},
	{
		id: "organization",
		label: "组织与人员",
		description: "组织、团队与人员",
	},
];

export const BUSINESS_ENTITY_TYPES: BusinessEntityType[] = [
	{
		type: "account",
		label: "客户",
		description: "签约或跟进的客户主体",
		domain: "customer",
		attributes: [
			{ name: "industry", label: "行业" },
			{ name: "level", label: "客户分层" },
			{ name: "owner", label: "负责人" },
		],
	},
	{
		type: "contact",
		label: "联系人",
		description: "客户侧对接人",
		domain: "customer",
		attributes: [
			{ name: "role", label: "角色" },
			{ name: "department", label: "部门" },
		],
	},
	{
		type: "opportunity",
		label: "商机",
		description: "在谈的销售机会",
		domain: "customer",
		attributes: [
			{ name: "stage", label: "阶段" },
			{ name: "amount", label: "金额" },
			{ name: "closeDate", label: "预计成交日期" },
		],
	},
	{
		type: "activity",
		label: "活动",
		description: "拜访、会议或评审等业务活动",
		domain: "customer",
		attributes: [
			{ name: "kind", label: "类型" },
			{ name: "happenedAt", label: "发生时间" },
		],
	},
	{
		type: "project",
		label: "项目",
		description: "交付中的项目",
		domain: "delivery",
		attributes: [
			{ name: "status", label: "状态" },
			{ name: "startDate", label: "开始日期" },
			{ name: "endDate", label: "结束日期" },
		],
	},
	{
		type: "contract",
		label: "合同",
		description: "与客户签署的合同",
		domain: "delivery",
		attributes: [
			{ name: "amount", label: "金额" },
			{ name: "signedAt", label: "签署日期" },
			{ name: "status", label: "状态" },
		],
	},
	{
		type: "delivery",
		label: "交付物",
		description: "项目产生的可验收产出",
		domain: "delivery",
		attributes: [
			{ name: "status", label: "状态" },
			{ name: "dueDate", label: "交付日期" },
		],
	},
	{
		type: "product",
		label: "产品",
		description: "在售产品或云资源",
		domain: "offering",
		attributes: [
			{ name: "category", label: "类别" },
			{ name: "version", label: "版本" },
		],
	},
	{
		type: "solution",
		label: "解决方案",
		description: "面向场景的解决方案",
		domain: "offering",
		attributes: [{ name: "category", label: "类别" }],
	},
	{
		type: "organization",
		label: "组织",
		description: "客户组织或内部组织",
		domain: "organization",
		attributes: [
			{ name: "industry", label: "行业" },
			{ name: "scale", label: "规模" },
		],
	},
	{
		type: "team",
		label: "团队",
		description: "承担客户或交付职责的团队",
		domain: "organization",
		attributes: [{ name: "function", label: "职能" }],
	},
	{
		type: "person",
		label: "人员",
		description: "内部成员或客户方人员",
		domain: "organization",
		attributes: [
			{ name: "role", label: "角色" },
			{ name: "title", label: "职位" },
		],
	},
];

export const BUSINESS_RELATION_TYPES: BusinessRelationType[] = [
	{
		type: "has_contact",
		label: "对接人",
		description: "客户主体下的联系人",
		domain: "customer",
		from: ["account"],
		to: ["contact"],
	},
	{
		type: "pursues",
		label: "跟进",
		description: "团队或人员跟进商机",
		domain: "customer",
		from: ["team", "person"],
		to: ["opportunity"],
	},
	{
		type: "converts_to",
		label: "转化",
		description: "商机转化为项目",
		domain: "customer",
		from: ["opportunity"],
		to: ["project"],
	},
	{
		type: "signed_with",
		label: "签约",
		description: "合同与客户签约",
		domain: "delivery",
		from: ["contract"],
		to: ["account"],
	},
	{
		type: "covers",
		label: "覆盖",
		description: "合同覆盖的项目范围",
		domain: "delivery",
		from: ["contract"],
		to: ["project"],
	},
	{
		type: "delivers",
		label: "交付",
		description: "项目交付物",
		domain: "delivery",
		from: ["project"],
		to: ["delivery"],
	},
	{
		type: "uses_product",
		label: "使用产品",
		description: "项目或方案使用产品",
		domain: "offering",
		from: ["project", "solution"],
		to: ["product"],
	},
	{
		type: "belongs_to",
		label: "隶属",
		description: "人员或团队隶属组织",
		domain: "organization",
		from: ["person", "team"],
		to: ["organization", "team"],
	},
	{
		type: "participates_in",
		label: "参与",
		description: "人员或团队参与项目/商机",
		domain: "organization",
		from: ["person", "team"],
		to: ["project", "opportunity", "activity"],
	},
	{
		type: "owns_account",
		label: "负责",
		description: "人员或团队负责客户",
		domain: "organization",
		from: ["person", "team"],
		to: ["account"],
	},
];

export function findBusinessEntityType(
	type: string,
): BusinessEntityType | undefined {
	return BUSINESS_ENTITY_TYPES.find((entry) => entry.type === type);
}

export function findBusinessRelationType(
	type: string,
): BusinessRelationType | undefined {
	return BUSINESS_RELATION_TYPES.find((entry) => entry.type === type);
}

export function businessModel() {
	return {
		domains: BUSINESS_DOMAINS,
		entityTypes: BUSINESS_ENTITY_TYPES,
		relationTypes: BUSINESS_RELATION_TYPES,
	};
}
