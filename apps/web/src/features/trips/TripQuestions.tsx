import type { TripQuestion, TripsState } from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleHelpIcon } from "lucide-react";
import type { FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";

/** What Alfred isn't sure of, each with its answers. Nothing changes until one is picked. */
export function TripQuestions({ questions }: { questions: TripQuestion[] }) {
  const client = useQueryClient();
  const answer = useMutation({
    mutationFn: ({ id, said }: { id: string; said: string }) =>
      api<TripsState>(`/api/trips/questions/${id}`, jsonBody({ answer: said })),
    onSuccess: (state) => client.setQueryData(queryKeys.trips, state),
    onError: (error) => toast.error(error.message),
  });
  if (!questions.length) return null;
  const submit = (id: string) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    answer.mutate({ id, said: String(new FormData(e.currentTarget).get("answer")) });
  };
  return (
    <section
      aria-label="Please check"
      className="border-brass/40 bg-brass/5 mt-6 rounded-2xl border p-5"
    >
      <h2 className="font-display text-foreground flex items-center gap-2.5 text-2xl font-medium">
        <CircleHelpIcon aria-hidden className="text-brass size-5" />
        Please check
      </h2>
      <ul className="divide-border/70 mt-1 divide-y">
        {questions.map(({ id, text, options, input }) => (
          <li key={id} className="py-4 last:pb-0">
            <p className="text-foreground max-w-prose leading-relaxed">{text}</p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {options.map((option) => (
                <Button
                  key={option}
                  variant="outline"
                  size="sm"
                  className="h-auto min-h-8 whitespace-normal"
                  disabled={answer.isPending}
                  onClick={() => answer.mutate({ id, said: option })}
                >
                  {option}
                </Button>
              ))}
              {input && (
                <form onSubmit={submit(id)} className="flex gap-2">
                  <Input name="answer" type={input} required aria-label={text} className="w-40" />
                  <Button type="submit" variant="outline" disabled={answer.isPending}>
                    Save
                  </Button>
                </form>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
