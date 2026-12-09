export const metadata = {
  title: "speech-acoustics worker",
  description: "Parselmouth measure worker",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
