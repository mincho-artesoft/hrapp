import SwiftUI



/// A draggable bottom sheet menu with customizable bottom bar, horizontal & vertical content.
struct DraggableMenuView<
    BottomBarContent: View,
    HorizontalContent: View,
    VerticalContent: View
>: View {

    // MARK: — Config & Theme
    private let fixedBottomBarHeight = CalendarScrollLayout.bottomBarHeight
    private let handleHeight = CalendarScrollLayout.handleHeight
    private let collapsedPeekExtra = CalendarScrollLayout.collapsedPeekExtra

    @Binding var adaptiveBackgroundOpacity: CGFloat
    let backgroundOverride: Color?
    let backgroundDimmingOpacity: CGFloat
    @Environment(\.colorScheme) private var colorScheme
    private var adaptiveBackground: Color {
        if let backgroundOverride { return backgroundOverride }
        return colorScheme == .dark
            ? Color.black.opacity(adaptiveBackgroundOpacity)
            : Color.white.opacity(adaptiveBackgroundOpacity)
    }

    private var menuBackground: some View {
        ZStack {
            adaptiveBackground
            if backgroundDimmingOpacity > 0 {
                Color.black.opacity(backgroundDimmingOpacity)
            }
        }
    }

    // MARK: — External bindings & callbacks
    @Binding var menuState: MenuState
    let onStateChange: (MenuState) -> Void

    // MARK: — Customizable slots
    let bottomBar: () -> BottomBarContent
    let horizontalScrollContent: HorizontalContent
    let verticalScrollContent: VerticalContent

    // MARK: — Internal state for dragging
    @GestureState private var dragGestureTranslationY: CGFloat = 0

    // MARK: — Init
    init(
        menuState: Binding<MenuState>,
        adaptiveBackgroundOpacity: Binding<CGFloat>,
        backgroundOverride: Color? = nil,
        backgroundDimmingOpacity: CGFloat = 0,
        @ViewBuilder bottomBar: @escaping () -> BottomBarContent,
        @ViewBuilder horizontalContent: () -> HorizontalContent,
        @ViewBuilder verticalContent: () -> VerticalContent,
        onStateChange: @escaping (MenuState) -> Void = { _ in }
    ) {
        self._menuState = menuState
        self._adaptiveBackgroundOpacity = adaptiveBackgroundOpacity
        self.backgroundOverride = backgroundOverride
        self.backgroundDimmingOpacity = min(max(backgroundDimmingOpacity, 0), 1)
        self.onStateChange = onStateChange

        self.bottomBar = bottomBar
        self.horizontalScrollContent = horizontalContent()
        self.verticalScrollContent = verticalContent()
    }

    // MARK: — View body
    var body: some View {
        GeometryReader { geometry in
            let screenHeight = geometry.size.height
            let screenWidth  = geometry.size.width
            let bottomSafe   = geometry.safeAreaInsets.bottom

            // Use the actual space below any notice, including after window resizing.
            let fullOffsetY = screenHeight * 0.2
            let clippingHeight = max(0, screenHeight - fixedBottomBarHeight)
            let collapsedOffsetY = max(
                fullOffsetY,
                clippingHeight - handleHeight + collapsedPeekExtra
            )

            // current drag position
            let restingY = menuState == .full ? fullOffsetY : collapsedOffsetY
            let dragY = restingY + dragGestureTranslationY
            let effectiveY = max(fullOffsetY, min(collapsedOffsetY, dragY))
            let drawerHeight = max(0, clippingHeight - fullOffsetY)

            ZStack(alignment: .bottom) {
                // 1. Transparent overlay to catch taps and collapse
                if menuState == .full {
                    Color.black.opacity(0.001)
                        .ignoresSafeArea()
                        .onTapGesture {
                            menuState = .collapsed
                            onStateChange(.collapsed)
                        }
                }

                // 2. The draggable menu
                VStack(spacing: 0) {
                    // Keep the drawer in the space above the bar. Clipping alone
                    // does not stop offscreen SwiftUI buttons from receiving taps.
                    slidingContentView(fullOffsetY: fullOffsetY,
                                       collapsedOffsetY: collapsedOffsetY)
                        .frame(width: screenWidth, height: drawerHeight, alignment: .top)
                        .background(menuBackground)
                        .offset(y: effectiveY - fullOffsetY)
                        .frame(height: drawerHeight, alignment: .top)
                        .clipped()
                        .frame(height: clippingHeight, alignment: .bottom)

                    // 2.2 The bottom bar
                    bottomBarView(bottomSafeArea: bottomSafe)
                        .frame(height: fixedBottomBarHeight)
                        .background(menuBackground)
                }
                .frame(width: screenWidth)
                .edgesIgnoringSafeArea([.top, .bottom])
            }
        }
        .edgesIgnoringSafeArea(CalendarSafeAreaLayout.ignoredEdges(.all))
    }

    // MARK: — Subviews

    @ViewBuilder
    private func slidingContentView(
        fullOffsetY: CGFloat,
        collapsedOffsetY: CGFloat
    ) -> some View {
        VStack(spacing: 0) {
            // Handle
            RoundedRectangle(cornerRadius: 3)
                .fill(Color.gray.opacity(0.6))
                .frame(width: 60, height: 6)
                .frame(maxWidth: .infinity, minHeight: handleHeight, maxHeight: handleHeight)
                .contentShape(Rectangle())
                .gesture(
                    dragGesture(fullOffset: fullOffsetY,
                                collapsedOffset: collapsedOffsetY)
                )

            // Content
            VStack(spacing: 0) {
                horizontalScrollContent
                    .frame(maxWidth: .infinity)
                verticalScrollContent
                    .padding(.bottom, 12)
            }
            .allowsHitTesting(menuState == .full && dragGestureTranslationY == 0)
            .accessibilityHidden(menuState != .full)
        }
    }

    @ViewBuilder
    private func bottomBarView(bottomSafeArea: CGFloat) -> some View {
        HStack(spacing: 0) {
            bottomBar()
        }
        .padding(.horizontal)
        .padding(.top, 5)
        .padding(.bottom, bottomSafeArea)
    }

    // MARK: — Drag logic

    private func dragGesture(
        fullOffset: CGFloat,
        collapsedOffset: CGFloat
    ) -> some Gesture {
        DragGesture(minimumDistance: 5, coordinateSpace: .global)
            .updating($dragGestureTranslationY) { value, state, _ in
                state = value.translation.height
            }
            .onEnded { value in
                let snapPoints = [collapsedOffset, fullOffset]
                let restingY = menuState == .full ? fullOffset : collapsedOffset
                let predicted = restingY + value.predictedEndTranslation.height
                let closest = snapPoints.min(by: {
                    abs($0 - predicted) < abs($1 - predicted)
                }) ?? collapsedOffset

                let newState: MenuState =
                    abs(closest - fullOffset) < 1 ? .full : .collapsed

                if newState != menuState {
                    menuState = newState
                    onStateChange(newState)
                }
            }
    }

}
