import { useQuery } from "@tanstack/react-query";
import { getSetupStatus } from "@/lib/api";

// Long stale time: once the wizard has run, it never un-runs, and polling
// this on every navigation would be one more request for no reason.
export function useSetupStatus() {
  return useQuery({
    queryKey: ["setup-status"],
    queryFn: getSetupStatus,
    staleTime: 5 * 60 * 1000,
  });
}
