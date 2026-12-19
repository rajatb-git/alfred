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
          // pointer-events-auto: an open dialog turns off clicks outside it, which would block Undo.
          toast:
            "group toast glass-strong pointer-events-auto !rounded-xl !text-foreground !shadow-2xl !shadow-black/20 !font-sans",
          description: "!text-muted-foreground",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
