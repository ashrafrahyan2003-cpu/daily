import SwiftUI
import WebKit

@main
struct DailyApp: App {
    var body: some Scene {
        WindowGroup { Workspace() }
    }
}

enum SectionID: String, CaseIterable, Identifiable {
    case today, calendar, focus, body, mem, later, insights, settings
    var id: String { rawValue }
    var title: String { self == .mem ? "Memories" : rawValue.capitalized }
    var symbol: String {
        switch self {
        case .today: return "sun.max"
        case .calendar: return "calendar"
        case .focus: return "timer"
        case .body: return "chart.xyaxis.line"
        case .mem: return "photo.on.rectangle"
        case .later: return "bookmark"
        case .insights: return "chart.bar"
        case .settings: return "gearshape"
        }
    }
}

struct Workspace: View {
    @StateObject private var model = DailyBrowser()
    @Environment(\.scenePhase) private var phase

    var body: some View {
        GeometryReader { geo in
            let sidebar = geo.size.width >= 1000 && geo.size.height >= 480
            VStack(spacing: 0) {
                HStack(spacing: 0) {
                    if model.signedIn && sidebar {
                        rail.frame(width: 214)
                        Divider()
                    }
                    ZStack {
                        WebContent(view: model.web).opacity(model.loading || model.failed ? 0 : 1)
                        if model.failed {
                            VStack(spacing: 16) {
                                Image(systemName: "wifi.exclamationmark").font(.largeTitle)
                                Text("Daily couldn’t open").font(.title2.bold())
                                Text("Check your connection and try again.").foregroundStyle(.secondary)
                                Button("Try again") { model.load() }.buttonStyle(.borderedProminent)
                            }
                        } else if model.loading {
                            VStack(spacing: 16) {
                                Image(systemName: "calendar").font(.system(size: 48)).foregroundStyle(.red)
                                Text("Daily").font(.largeTitle.bold())
                                ProgressView()
                            }
                        }
                    }
                }
                if model.signedIn && !sidebar {
                    Divider()
                    dock(extended: geo.size.width >= 700)
                }
            }
        }
        .background(Color(uiColor: .systemBackground))
        .tint(.red)
        .preferredColorScheme(model.dark ? .dark : .light)
        .onChange(of: phase) { newPhase in
            if newPhase == .active { model.resume() }
        }
        .alert(item: $model.dialog) { dialog in dialog.alert }
    }

    private func tab(_ item: SectionID, vertical: Bool) -> some View {
        let active = item == model.selected
        return Button {
            model.open(item.rawValue)
        } label: {
            let layout = vertical ? AnyLayout(HStackLayout(spacing: 13)) : AnyLayout(VStackLayout(spacing: 4))
            layout {
                Image(systemName: item.symbol)
                    .font(.system(size: 19, weight: .medium))
                    .foregroundStyle(active || vertical ? Color.red : Color.secondary)
                    .frame(width: 24, height: 23)
                Text(item.title).font(vertical ? .body : .caption2)
                    .fontWeight(active ? .semibold : .regular).lineLimit(1).minimumScaleFactor(0.7)
            }
            .padding(.horizontal, vertical ? 12 : 1)
            .frame(maxWidth: .infinity, minHeight: vertical ? 46 : 54, alignment: vertical ? .leading : .center)
            .background(active ? Color.primary.opacity(0.075) : Color.clear, in: RoundedRectangle(cornerRadius: 13))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(active ? .isSelected : [])
        .keyboardShortcut(KeyEquivalent(Character(String((SectionID.allCases.firstIndex(of: item) ?? 0) + 1))), modifiers: .command)
    }

    private var rail: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 10) {
                    VStack(spacing: -1) {
                        Text(Date(), format: .dateTime.weekday(.abbreviated))
                            .textCase(.uppercase).font(.system(size: 10, weight: .bold)).foregroundStyle(.red)
                        Text(Date(), format: .dateTime.day()).font(.title3)
                    }
                    .frame(width: 40, height: 42).background(.white, in: RoundedRectangle(cornerRadius: 10))
                    .foregroundStyle(.black).shadow(color: .black.opacity(0.09), radius: 3)
                    Text("Daily").font(.title.bold())
                }.padding(.horizontal, 10).padding(.vertical, 22)
                ForEach(SectionID.allCases) { tab($0, vertical: true) }
                Divider().padding(.vertical, 12)
                ForEach(quick, id: \.key) { action in
                    Button { model.open(action.key) } label: {
                        Label(action.label, systemImage: action.symbol)
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                    }.padding(.horizontal, 12).buttonStyle(.plain)
                }
            }.padding(.horizontal, 13)
        }.background(Color(uiColor: .secondarySystemBackground))
    }

    private let quick = [
        (key: "food", label: "Log food", symbol: "fork.knife"),
        (key: "capture", label: "New note", symbol: "square.and.pencil"),
        (key: "add", label: "New task", symbol: "plus.circle"),
        (key: "appearance", label: "Appearance", symbol: "circle.lefthalf.filled")
    ]

    private func dock(extended: Bool) -> some View {
        HStack(spacing: 1) {
            ForEach(extended ? SectionID.allCases : [.today, .calendar, .focus, .body]) { tab($0, vertical: false) }
            Menu {
                ForEach(quick, id: \.key) { action in
                    Button { model.open(action.key) } label: { Label(action.label, systemImage: action.symbol) }
                }
                if !extended {
                    Divider()
                    ForEach([SectionID.mem, .later, .insights, .settings]) { item in
                        Button { model.open(item.rawValue) } label: { Label(item.title, systemImage: item.symbol) }
                    }
                }
            } label: {
                VStack(spacing: 4) {
                    Image(systemName: extended ? "plus.circle.fill" : "ellipsis.circle").font(.title2)
                    Text(extended ? "Quick add" : "More").font(.caption2)
                }.frame(maxWidth: .infinity, minHeight: 54)
            }
        }.padding(.horizontal, 6).padding(.vertical, 5).background(.regularMaterial)
    }
}

struct WebContent: UIViewRepresentable {
    let view: WKWebView
    func makeUIView(context: Context) -> WKWebView { view }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
