/**
 * Who may do what with automations. Pure.
 *
 * Building and changing automations is for people who may change settings
 * (owner and admin). The lead of a module (someone with full access to its
 * main area) may switch that module's ready-made automations on and off, and
 * sees only those.
 */
import { can, type Grantee } from "../permissions";
import type { ModuleName } from "./catalog";

export function ledModules(who: Grantee): ModuleName[] {
  const out: ModuleName[] = [];
  if (can(who, "projects", "delete")) out.push("projects");
  if (can(who, "deals", "delete")) out.push("sales");
  if (can(who, "invoices", "delete")) out.push("finance");
  return out;
}

export const canBuildAutomations = (who: Grantee): boolean => can(who, "settings", "edit");

export const canSeeAutomations = (who: Grantee): boolean => can(who, "settings") || ledModules(who).length > 0;

/** Whether the person may see this automation at all. */
export function canSeeAutomation(who: Grantee, automation: { module: string; templateKey: string | null }): boolean {
  if (can(who, "settings")) return true;
  return automation.templateKey !== null && ledModules(who).includes(automation.module as ModuleName);
}

/** Whether the person may switch this automation on and off. */
export function canSwitchAutomation(who: Grantee, automation: { module: string; templateKey: string | null }): boolean {
  if (canBuildAutomations(who)) return true;
  return automation.templateKey !== null && ledModules(who).includes(automation.module as ModuleName);
}
