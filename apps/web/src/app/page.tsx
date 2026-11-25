import { AccUiMark } from "@acc/ui";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-6 px-6 py-16">
      <AccUiMark />
      <Card>
        <CardHeader>
          <CardTitle>
            <h1>Agent Control Center</h1>
          </CardTitle>
          <CardDescription>
            Scaffold placeholder. Dashboard screens are not part of this pass.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p>
            Packages, the registry folder, and CI are in place. Feature work starts
            after design review.
          </p>
        </CardContent>
        <CardFooter>
          <Button variant="outline" disabled>
            Open dashboard
          </Button>
        </CardFooter>
      </Card>
    </main>
  );
}
