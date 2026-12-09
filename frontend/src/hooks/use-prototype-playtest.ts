"use client";

import { useQuery } from "@tanstack/react-query";
import { qk } from "@/lib/query-keys";
import { readVerifiedPrototype } from "@/lib/prototype-playtest";

export function usePrototypePlaytest(projectId: string, version: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.projects.prototype(projectId, version),
    queryFn: () => readVerifiedPrototype(projectId, version),
    enabled,
    retry: false,
    staleTime: Infinity,
  });
}
