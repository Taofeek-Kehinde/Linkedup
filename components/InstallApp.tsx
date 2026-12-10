    "use client";

import { Download } from "lucide-react";
import { useEffect, useState } from "react";

export default function InstallApp() {

    const [installPrompt, setInstallPrompt] = useState<any>(null);
    const [showButton, setShowButton] = useState(false);
    const [isIOS, setIsIOS] = useState(false);


    useEffect(() => {

        const isIOSDevice =

            /iphone|ipad|ipod/i.test(
                navigator.userAgent
            );


        const isStandalone =
            window.matchMedia(
                "(display-mode: standalone)"
            ).matches ||
            (navigator as any).standalone === true;


        // Already installed
        if (isStandalone) {
            return;
        }


        setIsIOS(isIOSDevice);

        const iosPromptShown =
            localStorage.getItem(
                "ios-install-prompt"
            );


        if (isIOSDevice && iosPromptShown) {
            setShowButton(false);
        }


        // Android / Chrome / Edge
        window.addEventListener(
            "beforeinstallprompt",
            (event: any) => {

                event.preventDefault();

                setInstallPrompt(event);

                setShowButton(true);

            }
        );


        // iPhone / iPad Safari
        if (isIOSDevice) {

            setShowButton(true);

        }


    }, []);

    async function installApp() {


        // iPhone / iPad
        if (isIOS) {

            alert(
                "Install CandySwap:\n\n" +
                "1. Tap Share button\n" +
                "2. Select Add to Home Screen\n" +
                "3. Tap Add"
            );

            localStorage.setItem(
                "ios-install-prompt",
                "shown"
            );


            return;

        }



        // Android/Desktop
        if (!installPrompt) {
            return;
        }


        installPrompt.prompt();


        const result =
            await installPrompt.userChoice;


        if (result.outcome === "accepted") {

            console.log(
                "CandySwap installed"
            );

        }


        if (result.outcome === "accepted") {
            setInstallPrompt(null);
            setShowButton(false);
        }

    }



    if (!showButton) {
        return null;
    }



    return (
        <button
            type="button"
            onClick={installApp}
            aria-label="Install CandySwap"
            className="inline-flex min-h-9 items-center gap-2 rounded-full border border-white bg-red-600 px-4 py-2 text-[10px] font-medium uppercase tracking-wide text-white shadow-sm transition-colors hover:border-white hover:bg-red-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 sm:text-xs"
        >
            <Download size={14} strokeWidth={1.75} aria-hidden="true" />
            INSTALL CANDYSWAP
        </button>
    );

}
