import { auth } from "@/auth";
import AdminDashboard from "@/components/AdminDashboard";
import Footer from "@/components/Footer";
import GeoUpdater from "@/components/GeoUpdater";
import PartnerDashboard from "@/components/PartnerDashboard";
import PublicHome from "@/components/PublicHome";
import connectDb from "@/lib/db";
import User from "@/models/user.model";

export default async function Home() {
  const session = await auth();
  let plainUser: { _id: string; role: string } | null = null;

  if (session?.user?.email) {
    await connectDb();
    const user = await User.findOne({ email: session.user.email.toLowerCase().trim() })
      .select("_id role")
      .lean();
    if (user) {
      plainUser = { _id: String(user._id), role: user.role };
    }
  }

  return (
    <div className="w-full min-h-screen bg-white">
      <GeoUpdater userId={plainUser?._id || ""} />
      {plainUser?.role === "partner" ? (
        <PartnerDashboard />
      ) : plainUser?.role === "admin" ? (
        <AdminDashboard />
      ) : (
        <PublicHome />
      )}
      <Footer />
    </div>
  );
}
