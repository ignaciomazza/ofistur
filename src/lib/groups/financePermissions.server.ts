import {
  getBookingComponentGrants,
  getFinanceSectionGrants,
} from "@/lib/accessControl";
import { resolveGroupFinancePermissions } from "@/lib/groups/financePermissions";
import type { AuthContext } from "@/lib/auth";

export async function getGroupFinancePermissions(auth: AuthContext) {
  const [finance, booking] = await Promise.all([
    getFinanceSectionGrants(auth.id_agency, auth.id_user),
    getBookingComponentGrants(auth.id_agency, auth.id_user),
  ]);
  return resolveGroupFinancePermissions(auth.role, finance, booking);
}
