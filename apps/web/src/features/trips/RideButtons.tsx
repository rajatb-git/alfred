import type { TripDrive } from "@alfred/shared";
import { Button } from "@/components/ui/button";

/** Opens Uber or Lyft with the trip filled in, to look at the price and book there. */
export function RideButtons({ drive }: { drive: TripDrive }) {
  if (!drive.rides) return null;
  return (
    <>
      <Button variant="outline" size="lg" className="h-12" asChild>
        <a href={drive.rides.uber} target="_blank" rel="noopener noreferrer">
          Open Uber
        </a>
      </Button>
      <Button variant="outline" size="lg" className="h-12" asChild>
        <a href={drive.rides.lyft} target="_blank" rel="noopener noreferrer">
          Open Lyft
        </a>
      </Button>
    </>
  );
}
