cask "markova" do
  version "0.1.2"
  sha256 "83a4d2555317b6a6eae05679b4e6b03c08297980b0e5c3c72426bfa53103ec98"

  url "https://github.com/Nikhil-Nagendra/markova/releases/download/v#{version}/Markova_#{version}_universal.dmg"
  name "Markova"
  desc "Offline Markdown reader"
  homepage "https://github.com/Nikhil-Nagendra/markova"

  depends_on macos: :big_sur

  app "Markova.app"

  zap trash: [
    "~/Library/Application Support/app.markova.reader",
    "~/Library/Caches/app.markova.reader",
    "~/Library/WebKit/app.markova.reader",
  ]

  caveats <<~CAVEATS
    Markova is not notarized by Apple, so macOS may block it the first time.
    Open System Settings > Privacy & Security and click "Open Anyway".
    Details: https://github.com/Nikhil-Nagendra/markova/blob/main/docs/INSTALL.md
  CAVEATS
end
