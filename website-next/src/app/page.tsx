import { Navbar } from "@/components/navbar/Navbar";
import { Hero } from "@/components/hero/Hero";
import { RideExperience } from "@/components/ride-experience/RideExperience";
import { WhyDashboard } from "@/components/why/WhyDashboard";
import { Safety } from "@/components/safety/Safety";
import { Drivers } from "@/components/drivers/Drivers";
import { Nigeria } from "@/components/nigeria/Nigeria";
import { AppDownload } from "@/components/app-download/AppDownload";
import { Footer } from "@/components/footer/Footer";

export default function Home() {
  return (
    <>
      <Navbar />
      <main id="main">
        <Hero />
        <RideExperience />
        <WhyDashboard />
        <Safety />
        <Nigeria />
        <Drivers />
        <AppDownload />
      </main>
      <Footer />
    </>
  );
}
