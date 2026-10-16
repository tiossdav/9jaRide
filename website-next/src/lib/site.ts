/** Where things are. Change an address here and it changes everywhere on the site. */
export const SITE = {
  name: "9jaRide",
  fullName: "9jaRide Pro",
  url: "https://9jaridepro.com",
  tagline: "Move Freely. Move Smart. Move with 9jaRide.",
  description:
    "9jaRide is a modern Nigerian ride-hailing and mobility app. See your fare before you ride, follow your driver live, get help in one tap, or drive with 9jaRide and earn on your own time.",
  email: "support@9jaridepro.com",
};

/**
 * The app download links. Until the apps are on the stores, the buttons say "coming soon". When a link goes live,
 * put its address here and set `live` to true: the buttons switch on by themselves.
 */
export const STORES = {
  android: { live: false, href: "#app", label: "Google Play" },
  ios: { live: false, href: "#app", label: "App Store" },
  driverAndroid: { live: false, href: "#drive" },
};

export const NAV = [
  { href: "/#ride", label: "Ride" },
  { href: "/drive/", label: "Drive" },
  { href: "/#safety", label: "Safety" },
  { href: "/#about", label: "About" },
  { href: "/#help", label: "Help" },
];
