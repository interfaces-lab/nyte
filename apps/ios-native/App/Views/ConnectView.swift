import NyteKit
import SwiftUI
import UIKit

struct ConnectView: View {
    @Environment(HostManager.self) private var hostManager
    @Environment(\.colorScheme) private var colorScheme

    @State private var showScanner = false
    @State private var showManualSheet = false
    @State private var address = ""
    @State private var computerName = ""
    @State private var busy = false
    @State private var errorMessage: String?

    var body: some View {
        ZStack(alignment: .bottom) {
            NyteColors.background(colorScheme)
                .ignoresSafeArea()

            VStack(spacing: 0) {
                Spacer(minLength: 48)

                VStack(spacing: 12) {
                    NyteAppTile(size: 88, stylized: true)
                        .padding(.bottom, 4)

                    Text("Nyte")
                        .font(NyteType.display)
                        .foregroundStyle(NyteColors.foreground(colorScheme))

                    Text("Your agents keep working on your computer.\nFollow along and reply from here.")
                        .font(NyteType.body)
                        .foregroundStyle(NyteColors.muted(colorScheme))
                        .multilineTextAlignment(.center)
                        .lineSpacing(2)
                        .padding(.horizontal, 24)
                }

                Spacer(minLength: 24)

                PairHostCard(
                    showIcon: false,
                    busy: busy,
                    errorMessage: errorMessage,
                    onManual: {
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                        errorMessage = nil
                        showManualSheet = true
                    },
                    onScanQR: {
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                        errorMessage = nil
                        showScanner = true
                    }
                )
                .padding(.horizontal, NyteGrid.outerMargin)
                .padding(.bottom, NyteGrid.outerMargin)
            }
        }
        .sheet(isPresented: $showScanner) {
            QRScannerSheet { payload in
                showScanner = false
                Task { await connectScanned(payload) }
            }
        }
        .sheet(isPresented: $showManualSheet) {
            ManualConnectSheet(
                address: $address,
                computerName: $computerName,
                busy: busy,
                errorMessage: errorMessage,
                onConnect: {
                    Task { await connectTyped() }
                }
            )
        }
    }

    private func connectTyped() async {
        errorMessage = nil
        do {
            let parsed = try AddressParser.parse(name: computerName, address: address)
            await performConnect(parsed)
        } catch {
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func connectScanned(_ payload: String) async {
        errorMessage = nil
        do {
            let parsed = try AddressParser.parseQRCode(payload)
            computerName = parsed.name
            address = parsed.url.absoluteString
            await performConnect(parsed)
        } catch {
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func performConnect(_ connection: HostConnection) async {
        busy = true
        defer { busy = false }
        do {
            try await hostManager.connect(to: connection)
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            showManualSheet = false
        } catch {
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            errorMessage = error.localizedDescription
        }
    }
}

struct PairHostCard: View {
    @Environment(\.colorScheme) private var colorScheme

    var showIcon: Bool = true
    let busy: Bool
    let errorMessage: String?
    let onManual: () -> Void
    let onScanQR: () -> Void

    var body: some View {
        VStack(spacing: 16) {
            VStack(spacing: 8) {
                if showIcon {
                    NyteAppTile(size: 56, stylized: true)
                        .padding(.bottom, 2)
                }

                Text("Pair with Your Computer")
                    .font(NyteType.title)
                    .foregroundStyle(NyteColors.foreground(colorScheme))
                    .multilineTextAlignment(.center)

                Text("Scan the pairing code Nyte shows on your computer, or enter its Tailscale address.")
                    .font(NyteType.description)
                    .foregroundStyle(NyteColors.muted(colorScheme))
                    .multilineTextAlignment(.center)
                    .lineSpacing(1)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 12)
            }

            if let errorMessage {
                Text(errorMessage)
                    .font(NyteType.footnote)
                    .foregroundStyle(NyteColors.danger(colorScheme))
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .frame(maxWidth: .infinity)
                    .background(NyteColors.danger(colorScheme).opacity(0.08))
                    .clipShape(RoundedRectangle(cornerRadius: NyteRadii.control, style: .continuous))
            }

            VStack(spacing: NyteGrid.controlClearance) {
                Button(action: onScanQR) {
                    Group {
                        if busy {
                            ProgressView()
                                .tint(.white)
                        } else {
                            Label("Scan Pairing Code", systemImage: "qrcode.viewfinder")
                                .font(NyteType.button)
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .frame(minHeight: 40)
                }
                .nyteGlassButton(prominent: true)
                .controlSize(.large)
                .buttonBorderShape(.capsule)
                .disabled(busy)
                Button(action: onManual) {
                    Text("Enter Address")
                        .font(NyteType.button)
                        .foregroundStyle(NyteColors.foreground(colorScheme))
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: 40)
                }
                .nyteGlassButton(prominent: false)
                .controlSize(.large)
                .buttonBorderShape(.capsule)
                .disabled(busy)

            }
            .padding(.top, 4)
        }
        .padding(.top, 24)
        .padding(.horizontal, NyteGrid.innerPadding)
        .padding(.bottom, NyteGrid.innerPadding)
        .background(NyteColors.surface(colorScheme))
        .clipShape(RoundedRectangle(cornerRadius: NyteRadii.sheet, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: NyteRadii.sheet, style: .continuous)
                .stroke(NyteColors.border(colorScheme), lineWidth: 1)
        )
        .shadow(
            color: colorScheme == .dark ? .clear : Color.black.opacity(0.10),
            radius: 24,
            x: 0,
            y: 10
        )
    }
}

enum PairStart: Identifiable {
    case choose
    case manual
    case scan

    var id: Self { self }
}

struct PairHostModalSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(HostManager.self) private var hostManager
    @Environment(\.colorScheme) private var colorScheme

    let start: PairStart

    @State private var showScanner = false
    @State private var showManual = false
    @State private var address = ""
    @State private var computerName = ""
    @State private var busy = false
    @State private var errorMessage: String?

    var body: some View {
        Group {
            if showManual {
                ManualConnectSheet(
                    address: $address,
                    computerName: $computerName,
                    busy: busy,
                    errorMessage: errorMessage,
                    onConnect: { Task { await connectTyped() } }
                )
            } else {
                VStack(spacing: 0) {
                    Spacer(minLength: 12)
                    PairHostCard(
                        busy: busy,
                        errorMessage: errorMessage,
                        onManual: {
                            errorMessage = nil
                            showManual = true
                        },
                        onScanQR: {
                            errorMessage = nil
                            showScanner = true
                        }
                    )
                    .padding(.horizontal, NyteGrid.outerMargin)
                    .padding(.bottom, NyteGrid.outerMargin)
                }
                .background(NyteColors.background(colorScheme).ignoresSafeArea())
                .presentationDetents([.height(400)])
                .presentationDragIndicator(.visible)
            }
        }
        .onAppear {
            switch start {
            case .choose: break
            case .manual: showManual = true
            case .scan: showScanner = true
            }
        }
        .sheet(isPresented: $showScanner) {
            QRScannerSheet { payload in
                showScanner = false
                Task { await connectScanned(payload) }
            }
        }
    }

    private func connectTyped() async {
        errorMessage = nil
        do {
            let parsed = try AddressParser.parse(name: computerName, address: address)
            await performConnect(parsed)
        } catch {
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func connectScanned(_ payload: String) async {
        errorMessage = nil
        do {
            let parsed = try AddressParser.parseQRCode(payload)
            await performConnect(parsed)
        } catch {
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            errorMessage = error.localizedDescription
        }
    }

    private func performConnect(_ connection: HostConnection) async {
        busy = true
        defer { busy = false }
        do {
            try await hostManager.connect(to: connection)
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            dismiss()
        } catch {
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            errorMessage = error.localizedDescription
        }
    }
}

struct ManualConnectSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @Binding var address: String
    @Binding var computerName: String
    let busy: Bool
    let errorMessage: String?
    let onConnect: () -> Void

    @FocusState private var addressFocused: Bool

    private var canSubmit: Bool {
        !address.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !busy
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                VStack(spacing: 0) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("Address")
                            .font(NyteType.footnote)
                            .foregroundStyle(NyteColors.muted(colorScheme))
                        TextField("my-mac.tailnet.ts.net", text: $address)
                            .font(NyteType.body)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .keyboardType(.URL)
                            .submitLabel(.go)
                            .focused($addressFocused)
                            .disabled(busy)
                            .onSubmit {
                                if canSubmit { onConnect() }
                            }
                    }
                    .padding(.horizontal, NyteGrid.innerPadding)
                    .padding(.vertical, 13)

                    Rectangle()
                        .fill(NyteColors.separator(colorScheme))
                        .frame(height: 1)
                        .padding(.leading, NyteGrid.innerPadding)
                        .padding(.trailing, NyteGrid.innerPadding)

                    VStack(alignment: .leading, spacing: 5) {
                        Text("Name")
                            .font(NyteType.footnote)
                            .foregroundStyle(NyteColors.muted(colorScheme))
                        TextField("Optional, such as Studio", text: $computerName)
                            .font(NyteType.body)
                            .autocorrectionDisabled()
                            .submitLabel(.go)
                            .disabled(busy)
                            .onSubmit {
                                if canSubmit { onConnect() }
                            }
                    }
                    .padding(.horizontal, NyteGrid.innerPadding)
                    .padding(.vertical, 13)
                }
                .background(NyteColors.surface(colorScheme))
                .clipShape(RoundedRectangle(cornerRadius: NyteRadii.card, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: NyteRadii.card, style: .continuous)
                        .stroke(NyteColors.border(colorScheme), lineWidth: 1)
                )

                if let errorMessage {
                    Text(errorMessage)
                        .font(NyteType.footnote)
                        .foregroundStyle(NyteColors.danger(colorScheme))
                        .frame(maxWidth: .infinity, alignment: .leading)
                }

                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    onConnect()
                } label: {
                    Group {
                        if busy {
                            ProgressView()
                                .tint(.white)
                        } else {
                            Text("Connect")
                                .font(NyteType.button)
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .frame(minHeight: 40)
                }
                .nyteGlassButton(prominent: true)
                .controlSize(.large)
                .buttonBorderShape(.capsule)
                .disabled(!canSubmit)

                Text("Nyte on your computer shows its address. This iPhone needs to be on the same tailnet.")
                    .font(NyteType.footnote)
                    .foregroundStyle(NyteColors.muted(colorScheme))
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 8)

                Spacer()
            }
            .padding(NyteGrid.outerMargin)
            .background(NyteColors.background(colorScheme).ignoresSafeArea())
            .navigationTitle("Enter Address")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
            .onAppear { addressFocused = true }
        }
        .presentationDetents([.medium])
        .presentationDragIndicator(.visible)
    }
}
