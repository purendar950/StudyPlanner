import "@/components/current-affairs/monthly.css";
import { MockListSkeleton } from "../MockListSkeleton";

export default function Loading() {
  return <div className="spca">
    <header className="spca-head"><h1>SSC Maths Best Questions</h1></header>
    <MockListSkeleton />
  </div>;
}
