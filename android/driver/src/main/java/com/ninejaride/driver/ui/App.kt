package com.ninejaride.driver.ui

import androidx.activity.compose.BackHandler
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ninejaride.driver.state.Dest
import com.ninejaride.driver.state.Dialog
import com.ninejaride.driver.state.DriverViewModel
import com.ninejaride.driver.state.Phase
import com.ninejaride.core.ui.components.Tab
import com.ninejaride.core.ui.components.TabBar
import com.ninejaride.driver.ui.screens.DateFilterSheet
import com.ninejaride.driver.ui.screens.LogoutSheet
import com.ninejaride.driver.ui.screens.BankAccountScreen
import com.ninejaride.driver.ui.screens.BonusScreen
import com.ninejaride.driver.ui.screens.DailyEarningsScreen
import com.ninejaride.driver.ui.screens.DeleteAccountScreen
import com.ninejaride.driver.ui.screens.EarningsScreen
import com.ninejaride.driver.ui.screens.FundWalletScreen
import com.ninejaride.driver.ui.screens.GoOnlineChecksScreen
import com.ninejaride.driver.ui.screens.HelpScreen
import com.ninejaride.driver.ui.screens.HomeDialogs
import com.ninejaride.driver.ui.screens.HomeScreen
import com.ninejaride.driver.ui.screens.InboxScreen
import com.ninejaride.driver.ui.screens.LocationPermissionScreen
import com.ninejaride.driver.ui.screens.OtpScreen
import com.ninejaride.driver.ui.screens.PayoutScreen
import com.ninejaride.driver.ui.screens.PersonalDetailsScreen
import com.ninejaride.driver.ui.screens.ProfileScreen
import com.ninejaride.driver.ui.screens.RideFlow
import com.ninejaride.driver.ui.screens.SignInScreen
import com.ninejaride.driver.ui.screens.SplashScreen
import com.ninejaride.driver.ui.screens.TransactionsScreen
import com.ninejaride.driver.ui.screens.TripDetailsScreen
import com.ninejaride.driver.ui.screens.TripsScreen
import com.ninejaride.driver.ui.screens.UpdateRequiredScreen
import com.ninejaride.driver.ui.screens.VehicleScreen
import com.ninejaride.core.ui.theme.C

@Composable
fun App(vm: DriverViewModel = viewModel()) {
    LaunchedEffect(Unit) { vm.boot() }
    // Google Fleet Engine: while the driver is online, the Driver SDK reports the car there too (off unless built with -PfleetEngine=true)
    val hostActivity = androidx.compose.ui.platform.LocalContext.current as? android.app.Activity
    LaunchedEffect(vm.online) { com.ninejaride.driver.fleet.FleetEngineReporter.follow(hostActivity, vm.apiClient, vm.online) }
    val lifecycle = androidx.compose.ui.platform.LocalLifecycleOwner.current.lifecycle
    androidx.compose.runtime.DisposableEffect(lifecycle) {
        val watcher = androidx.lifecycle.LifecycleEventObserver { _, e ->
            if (e == androidx.lifecycle.Lifecycle.Event.ON_START) vm.setVisible(true)
            if (e == androidx.lifecycle.Lifecycle.Event.ON_STOP) vm.setVisible(false)
        }
        lifecycle.addObserver(watcher)
        onDispose { lifecycle.removeObserver(watcher) }
    }
    LaunchedEffect(vm.toast) { if (vm.toast != null) { kotlinx.coroutines.delay(3000); vm.toast = null } }

    // Light, dark, or whatever the phone is set to. Light is the default, so nobody's app changes until they choose.
    val systemDark = androidx.compose.foundation.isSystemInDarkTheme()
    C.dark = vm.appearance == "dark" || (vm.appearance == "system" && systemDark)
    val activity = androidx.compose.ui.platform.LocalContext.current as? androidx.activity.ComponentActivity
    androidx.compose.runtime.SideEffect {
        val bar = if (C.dark) androidx.activity.SystemBarStyle.dark(android.graphics.Color.TRANSPARENT) else androidx.activity.SystemBarStyle.light(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT)
        activity?.enableEdgeToEdge(statusBarStyle = bar, navigationBarStyle = bar)
    }
    LaunchedEffect(vm.phase) { vm.pendingConfirm = null; if (vm.phase == Phase.Offer && vm.current == Dest.Help) vm.pop() } // an offer that times out takes its question with it

    // A sheet opening over a text field must not stay hidden behind the keyboard.
    val keyboard = LocalSoftwareKeyboardController.current
    val focus = LocalFocusManager.current
    LaunchedEffect(vm.dialog) { if (vm.dialog != null) { focus.clearFocus(); keyboard?.hide() } }

    BackHandler(enabled = (vm.phase == Phase.None || vm.current == Dest.Help) && (vm.dialog != null || vm.stack.size > 1 || vm.tab != Tab.Home)) {
        when {
            vm.dialog != null && vm.dialog != Dialog.SignedIn -> vm.dialog = null
            vm.dialog != null -> {}
            vm.stack.size > 1 -> vm.pop()
            vm.tab != Tab.Home -> vm.tab = Tab.Home
        }
    }

    Box(Modifier.fillMaxSize().background(C.Bg)) {
        when (val d = vm.current) {
            Dest.Splash -> SplashScreen()
            Dest.SignIn -> SignInScreen(vm)
            Dest.SignUp -> com.ninejaride.driver.ui.screens.SignUpScreen(vm)
            Dest.Apply -> com.ninejaride.driver.ui.screens.ApplyScreen(vm)
            Dest.ApplicationStatus -> com.ninejaride.driver.ui.screens.ApplicationStatusScreen(vm)
            Dest.Settlement -> com.ninejaride.driver.ui.screens.SettlementScreen(vm)
            Dest.Otp -> OtpScreen(vm)
            Dest.LocationPermission -> LocationPermissionScreen(vm)
            Dest.UpdateRequired -> UpdateRequiredScreen(vm)
            Dest.Main -> Box(Modifier.fillMaxSize()) {
                Column(Modifier.fillMaxSize()) {
                    // The page takes whatever room is left; the tab bar below it never overlaps what scrolls.
                    Box(Modifier.weight(1f).fillMaxWidth()) {
                        when (vm.tab) {
                            Tab.Home -> HomeScreen(vm)
                            Tab.Trips -> TripsScreen(vm)
                            Tab.Earnings -> EarningsScreen(vm)
                            Tab.Profile -> ProfileScreen(vm)
                        }
                    }
                    TabBar(vm.tab, vm::selectTab)
                }
                // only when location is off or refused; nothing at all while it is on
                if (vm.phase == Phase.None) com.ninejaride.core.ui.components.LocationGuard("Turn it on so trips near you can find you.")
                if (vm.phase == Phase.None) {
                    HomeDialogs(vm)
                    if (vm.dialog == Dialog.DateFilter) DateFilterSheet(vm)
                    if (vm.dialog == Dialog.Logout) LogoutSheet(vm)
                }
            }
            Dest.Inbox -> InboxScreen(vm)
            // "Review" beside the trip audio notice opens that notice. The notice is a sheet, and sheets are drawn over Home, which is not on screen here, so it
            // is drawn over this screen too: before, the button looked dead.
            Dest.GoOnlineChecks -> Box(Modifier.fillMaxSize()) {
                GoOnlineChecksScreen(vm)
                if (vm.dialog == Dialog.RecordingPolicy) com.ninejaride.driver.ui.screens.RecordingPolicySheet(vm)
            }
            Dest.DailyEarnings -> DailyEarningsScreen(vm)
            Dest.Payout -> PayoutScreen(vm)
            Dest.BankAccountForm -> BankAccountScreen(vm)
            Dest.Transactions -> TransactionsScreen(vm)
            Dest.FundWallet -> FundWalletScreen(vm)
            Dest.Checkout -> vm.checkoutUrl?.let { url ->
                com.ninejaride.core.ui.components.PaystackCheckout(url, com.ninejaride.driver.BuildConfig.API_BASE_URL.trimEnd('/') + "/payments/return", onFinished = vm::finishCheckout, onClose = vm::finishCheckout)
            }
            Dest.PersonalDetails -> PersonalDetailsScreen(vm)
            Dest.VehicleDetails -> VehicleScreen(vm)
            Dest.Bonus -> BonusScreen(vm)
            Dest.Help -> HelpScreen(vm)
            Dest.DeleteAccount -> DeleteAccountScreen(vm)
            is Dest.TripDetails -> TripDetailsScreen(vm, d.code)
        }
        // The live ride covers everything else until it ends.
        if (vm.phase != Phase.None && vm.current != Dest.Help) {
            Box(Modifier.fillMaxSize().background(C.Bg)) { RideFlow(vm) }
        }
        vm.toast?.let { com.ninejaride.core.ui.components.TopToast(it.first, it.second, warning = vm.toastWarn) }
        vm.pendingConfirm?.let { com.ninejaride.core.ui.components.ConfirmSheet(it) { vm.pendingConfirm = null } }
        com.ninejaride.core.ui.components.LoadingOverlay(vm.loading.message)
    }
}
