import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import Home from "@/pages/Home";
import { ThemeProvider, useTheme } from "./contexts/ThemeContext";

function ThemeToaster() {
  const { theme } = useTheme();
  return <Toaster theme={theme} position="top-right" richColors />;
}

export default function App() {
  return <ThemeProvider defaultTheme="dark" switchable><TooltipProvider><Home /><ThemeToaster /></TooltipProvider></ThemeProvider>;
}
