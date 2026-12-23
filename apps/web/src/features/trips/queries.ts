import type { TripRecord, TripsState } from "@alfred/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query";

export function useTrips() {
  return useQuery({
    queryKey: queryKeys.trips,
    queryFn: () => api<TripsState>("/api/trips"),
    // A chat may have changed a trip since it was last open.
    refetchOnMount: "always",
    // Alfred may be building a page, here or from a chat.
    refetchInterval: ({ state }) => (state.data?.trips.some((t) => t.building) ? 1500 : 30_000),
  });
}

/** A change to one trip, whose answer is the trip as it is now. */
export function useTripChange() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ path, init }: { path: string; init?: RequestInit }) =>
      api<TripRecord>(`/api/trips${path}`, init),
    onSuccess: (trip) => {
      client.setQueryData<TripsState>(
        queryKeys.trips,
        (state) =>
          state && {
            ...state,
            trips: state.trips.some((t) => t.id === trip.id)
              ? state.trips.map((t) => (t.id === trip.id ? trip : t))
              : state.trips,
          },
      );
      void client.invalidateQueries({ queryKey: queryKeys.trips });
    },
    onError: (error) => toast.error(error.message),
  });
}
