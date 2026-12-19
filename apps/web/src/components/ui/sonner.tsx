import { Toaster as Sonner, type ToasterProps } from "sonner";
import { useAppearance } from "@/stores/appearance";

const Toaster = ({ ...props }: ToasterProps) => {
  const { resolved } = useAppearance();
  return (
    <Sonner
      theme={resolved}
      className="toaster group"
      position="top-center"
      toastOptions={{
        classNames: {
          toast:
            "group toast glass-strong !rounded-xl !text-foreground !shadow-2xl !shadow-black/20 !font-sans",
          description: "!text-muted-foreground",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
